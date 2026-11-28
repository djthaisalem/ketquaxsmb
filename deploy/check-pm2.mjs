let input='';for await(const part of process.stdin)input+=part;
const rows=JSON.parse(input.replace(/^\uFEFF/,''));const apps=rows.filter(r=>r.name==='ketquaxsmb');
if(apps.length!==1)throw Error('Expected exactly one ketquaxsmb PM2 app');
const e=apps[0].pm2_env;console.log(JSON.stringify({cwd:e.pm_cwd,script:e.pm_exec_path,port:e.PORT}));
