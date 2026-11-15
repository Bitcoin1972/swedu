const test=require('node:test');
const assert=require('node:assert/strict');
const data=require('../content/contact-services.json');
test('contact examples are concise, fully localized and use existing enquiry types',()=>{
 assert.equal(data.services.length,6);
 assert.equal(data.services[0].id,'capability');
 assert.equal(Object.keys(data.locales).length,16);
 for(const service of data.services)assert.ok(['partnership','bootcamp','governance','keynote'].includes(service.type));
 for(const locale of Object.values(data.locales)){
  assert.ok(locale.title&&locale.intro&&locale.heading&&locale.action);
  assert.equal(locale.items.length,6);
  for(const [title,body]of locale.items){assert.ok(title.length>0);assert.ok(body.length>40&&body.length<650);}
 }
});
