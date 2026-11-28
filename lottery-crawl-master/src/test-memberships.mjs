import crypto from 'node:crypto';
export const testMemberships = [
  ['test3ngay', 'trial'], ['test1tuan', 'week'], ['test1thang', 'month'],
  ['test3thang', 'quarter'], ['test6thang', 'half_year'], ['test1nam', 'year'],
];
export async function renewTestMembership(client, memberId) {
  await client.query(`UPDATE cms_users u SET
    trial_started_at=CASE WHEN p.plan_key='trial' THEN NOW() ELSE u.trial_started_at END,
    trial_ends_at=CASE WHEN p.plan_key='trial' THEN NOW()+INTERVAL '3 days' ELSE NULL END,
    membership_expires_at=CASE WHEN p.plan_key='trial' THEN NULL ELSE NOW()+
      CASE WHEN p.duration_months IS NOT NULL THEN make_interval(months=>p.duration_months)
      ELSE p.duration_days*INTERVAL '1 day' END END,
    updated_at=NOW()
    FROM member_test_access t JOIN membership_plans p ON p.id=t.plan_id
    WHERE u.id=$1 AND t.member_id=u.id AND t.enabled AND u.status='active'
      AND p.status='active' AND u.membership_plan_id=t.plan_id
      AND CASE WHEN p.plan_key='trial' THEN COALESCE(u.trial_ends_at,'-infinity'::timestamptz)<=NOW()
      ELSE COALESCE(u.membership_expires_at,'-infinity'::timestamptz)<=NOW() END`,[memberId]);
}
export async function provisionTestMemberships(client, password) {
  if (typeof password!=='string' || password.length<10) throw new Error('Test password needs 10+ characters.');
  const result=[];
  for(const [username,key] of testMemberships) {
    const plan=(await client.query("SELECT id FROM membership_plans WHERE plan_key=$1 AND status='active'",[key])).rows[0];
    if(!plan)throw new Error('Missing package '+key+'. Run migrate-vip-packages.mjs first.');
    const previous=(await client.query(`SELECT u.id,u.role,t.member_id AS test_id FROM cms_users u
      LEFT JOIN member_test_access t ON t.member_id=u.id WHERE LOWER(u.username)=LOWER($1) FOR UPDATE OF u`,[username])).rows[0];
    if(previous && (!previous.test_id || previous.role!=='member')) throw new Error('Reserved test username belongs to an unmarked account: '+username);
    const salt=crypto.randomBytes(16).toString('hex');
    const hash=await new Promise((resolve,reject)=>crypto.scrypt(password,salt,64,(error,key)=>error?reject(error):resolve(key.toString('hex'))));
    const stored=`scrypt$${salt}$${hash}`;
    let id=previous?.id;
    if(id) {
      await client.query(`UPDATE cms_users SET password_hash=$1,status='active',full_name=$2,
        membership_expires_at=CASE WHEN membership_plan_id=$3 THEN membership_expires_at ELSE NULL END,
        trial_ends_at=CASE WHEN membership_plan_id=$3 THEN trial_ends_at ELSE NULL END,
        membership_plan_id=$3,updated_at=NOW() WHERE id=$4`,[stored,'Kiểm thử · '+username,plan.id,id]);
    } else {
      id=(await client.query(`INSERT INTO cms_users(username,full_name,password_hash,role,status,membership_plan_id)
        VALUES ($1,$2,$3,'member','active',$4) RETURNING id`,[username,'Kiểm thử · '+username,stored,plan.id])).rows[0].id;
    }
    await client.query(`INSERT INTO member_test_access(member_id,plan_id,enabled) VALUES ($1,$2,TRUE)
      ON CONFLICT(member_id) DO UPDATE SET plan_id=EXCLUDED.plan_id,enabled=TRUE`,[id,plan.id]);
    await renewTestMembership(client,id);
    result.push({username,plan:key});
  }
  return result;
}
