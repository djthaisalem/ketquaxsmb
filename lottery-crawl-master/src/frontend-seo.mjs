const origin='https://ketquaxsmb.online';
const pages={
 result:['Kết quả XSMB hôm nay | Tra cứu xổ số miền Bắc','Tra cứu kết quả XSMB theo ngày, bảng giải xổ số miền Bắc và lô miền Bắc từ dữ liệu đã lưu.'],
 analysis:['Thống kê XSMB | Tần suất lô miền Bắc','Thống kê lô miền Bắc, tần suất XSMB, đầu đuôi và số kỳ chưa xuất hiện theo khoảng ngày.'],
 strategy:['Tài khoản thành viên | Thống kê VIP XSMB','Đăng nhập, quản lý gói và xem thống kê VIP XSMB theo quyền tài khoản.'],
};
export function frontendSeo(html,tab='result',admin=false){
 const key=Object.hasOwn(pages,tab)?tab:'result';
 const [title,description]=admin?['CMS quản trị | Kết quả XSMB','Trang quản trị nội bộ.']:pages[key];
 const url=origin+(admin?'/admin':'/app?tab='+key);
 const robots=admin||key==='strategy'?'noindex,follow,noarchive':'index,follow';
 const values={'name:description':description,'name:robots':robots,'property:og:title':title,'property:og:description':description,'property:og:url':url,'name:twitter:title':title,'name:twitter:description':description};
 html=html.replace(/<title>.*?<\/title>/s,'<title>'+title+'</title>');
 for(const [field,value]of Object.entries(values)){
 const [attr,name]=field.split(':',2); // og names contain another colon
 const metaName=field.slice(attr.length+1);
 const re=new RegExp('<meta '+attr+'="'+metaName+'"[^>]*>');
 const tag='<meta '+attr+'="'+metaName+'" content="'+value+'">';
 html=re.test(html)?html.replace(re,tag):html.replace('</head>',tag+'</head>');
 }
 html=html.replace(/<link\s+rel="canonical"[^>]*>/,'<link rel="canonical" href="'+url+'">');
 html=html.replace(/<script[^>]*type="application\/ld\+json"[^>]*>.*?<\/script>/gs,'');
 const graph=[{'@type':'WebPage','@id':url+'#webpage',url,name:title,description,inLanguage:'vi-VN',isPartOf:{'@id':origin+'/#website'}},{'@type':'WebSite','@id':origin+'/#website',url:origin+'/',name:'Kết quả XSMB',inLanguage:'vi-VN'},{'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Trang chủ',item:origin+'/'},{'@type':'ListItem',position:2,name:title,item:url}]}];
 return html.replace('</head>','<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@graph':graph})+'</script></head>');
}
