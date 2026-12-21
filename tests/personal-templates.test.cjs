const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {launch,until}=require('./harness.cjs');
const file=path.resolve(__dirname,'../index.html'),prefix='kmcu-ctl-mail:personal-template:v1:',legacy='kmcu_ct_email_custom_programs_v1';
let passed=0;const cases=[];
function test(name,fn){cases.push([name,fn]);}
async function setup(options={}){const x=await launch(file,options);x.$=s=>x.w.document.querySelector(s);x.eval=s=>x.w.eval(s);return x;}
async function click(x,id){x.$(id).click();await until(()=>!x.eval('personalTemplateState.busy'));}
async function save(x,name){x.$('#personalTemplateName').value=name;x.$('#personalTemplateSaveForm').dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>!x.eval('personalTemplateState.busy'));}
function keys(x){return Object.keys(x.w.localStorage).filter(k=>k.startsWith(prefix));}
function status(x){return x.$('#personalTemplateStatus').textContent;}
function select(x,key){x.$('#personalTemplateSelect').value=key;x.$('#personalTemplateSelect').dispatchEvent(new x.w.Event('change',{bubbles:true}));}
function model(x){return JSON.parse(x.eval('JSON.stringify(data)'));}
function normalized(value){const result=JSON.parse(JSON.stringify(value));result.blocks.forEach(b=>delete b.id);return result;}
async function closed(x,fn){try{await fn();assert.deepEqual(x.errors.map(e=>e.message),[]);}finally{x.w.close();}}

test('bundle matches runtime and all script syntax is valid',async()=>{
 const html=fs.readFileSync(file,'utf8'),runtime=fs.readFileSync(path.resolve(__dirname,'../personal-templates.js'),'utf8');
 assert.ok(html.includes('// BEGIN PERSONAL TEMPLATES\n'+runtime+'// END PERSONAL TEMPLATES\n'));
 new Function(html.split('<script>')[1].split('</script>')[0]);
});
test('save/load/independent edit, formatting, card links, themes and fields round-trip',async()=>{
 const x=await setup();await closed(x,async()=>{
  assert.equal(x.$('#loadPersonalTemplate').disabled,true);
  x.eval(`data.headline='개인 양식';data.headerChoice='winter';data.themePrimary='#123456';data.themeBackground='#fef0ee';data.richText=JSON.stringify({headline:{text:'개인 양식',html:'<strong>개인</strong> 양식'}});let card=data.blocks.find(b=>b.type==='card');card.links=[['새 자료','https://example.com/doc']];card.rows[0].push('행 버튼','https://example.com/row');data.blocks[0].hidden=true;update();`);
  const before=model(x),html=x.eval('build(false)');await save(x,'매월 안내');assert.equal(keys(x).length,1);assert.deepEqual(model(x),before);
  const key=keys(x)[0],raw=x.w.localStorage.getItem(key);assert.match(status(x),/저장했습니다/);
  x.eval(`data.headline='변경된 편집';data.blocks[1].links[0][0]='바뀐 자료';update()`);
  await click(x,'#loadPersonalTemplate');assert.deepEqual(normalized(model(x)),normalized(before));assert.equal(x.eval('build(false)'),html);
  x.eval(`data.headline='복사본만 수정';update()`);assert.equal(x.w.localStorage.getItem(key),raw);
  await click(x,'#loadPersonalTemplate');assert.equal(model(x).headline,'개인 양식');
 });
});
test('local storage reload restores saved list and preserves current draft separately',async()=>{
 const x=await setup();x.eval(`data.headline='원본';update()`);await save(x,'재사용');const storage=Object.fromEntries(Object.keys(x.w.localStorage).map(k=>[k,x.w.localStorage.getItem(k)]));x.w.close();
 const y=await setup({onBoot:w=>Object.entries(storage).forEach(([k,v])=>w.localStorage.setItem(k,v))});await closed(y,async()=>{
  assert.equal(keys(y).length,1);assert.equal(y.$('#personalTemplateSelect').options.length,2);select(y,keys(y)[0]);await click(y,'#loadPersonalTemplate');assert.equal(model(y).headline,'원본');
 });
});
test('same-name save confirms overwrite and keeps its ID, other templates and built-ins',async()=>{
 let answer=false,prompts=[];const x=await setup({confirm:question=>{prompts.push(question);return answer;}});await closed(x,async()=>{
  await save(x,'혁신적 교수법');const key=keys(x)[0],raw=x.w.localStorage.getItem(key);
  await save(x,'다른 양식');const other=keys(x)[1],otherRaw=x.w.localStorage.getItem(other);
  x.eval("data.headline='새 내용';data.themePrimary='#193462';update()");const newDoc=model(x);
  await save(x,' 혁신적 교수법 ');assert.equal(keys(x).length,2);assert.equal(x.w.localStorage.getItem(key),raw);assert.match(status(x),/취소/);assert.match(prompts.at(-1),/덮어쓸까요/);
  answer=true;await save(x,'혁신적 교수법');assert.match(status(x),/덮어써서 저장/);assert.equal(keys(x).length,2);
  const result=JSON.parse(x.w.localStorage.getItem(key));assert.equal(result.createdAt,JSON.parse(raw).createdAt);assert.equal(x.w.localStorage.getItem(other),otherRaw);assert.equal(x.$('#personalTemplateSelect').value,key);assert.deepEqual(model(x),newDoc);
  x.eval("data.headline='저장하지 않은 내용';update()");await click(x,'#loadPersonalTemplate');assert.equal(model(x).headline,'새 내용');assert.equal(model(x).themePrimary,'#193462');
  await save(x,'   ');await save(x,'x'.repeat(81));assert.equal(keys(x).length,2);
  assert.equal(x.$('#templateSelect').querySelectorAll('option[value="p:혁신적 교수법"]').length,1);
 });
});
test('overwrite does not replace a record changed while the confirmation is open',async()=>{
 let x,key; x=await setup({confirm:()=>{const record=JSON.parse(x.w.localStorage.getItem(key));record.name='다른 탭에서 바꿈';x.w.localStorage.setItem(key,JSON.stringify(record));return true;}});
 await closed(x,async()=>{
  await save(x,'원본');key=keys(x)[0];await save(x,'원본');
  assert.match(status(x),/다른 탭/);assert.equal(JSON.parse(x.w.localStorage.getItem(key)).name,'다른 탭에서 바꿈');
 });
});
test('rename and delete are isolated; canceled dialogs preserve stored/current data',async()=>{
 let answer='이름 변경',yes=false;const x=await setup({prompt:()=>answer,confirm:()=>yes});await closed(x,async()=>{
  await save(x,'첫 양식');const key=keys(x)[0],before=model(x);await click(x,'#renamePersonalTemplate');assert.equal(JSON.parse(x.w.localStorage.getItem(key)).name,'이름 변경');assert.deepEqual(model(x),before);
  answer=null;await click(x,'#renamePersonalTemplate');assert.equal(JSON.parse(x.w.localStorage.getItem(key)).name,'이름 변경');
  x.eval(`data.headline='보존할 편집';update()`);await click(x,'#loadPersonalTemplate');assert.equal(model(x).headline,'보존할 편집');
  await click(x,'#deletePersonalTemplate');assert.equal(keys(x).length,1);yes=true;await click(x,'#deletePersonalTemplate');assert.equal(keys(x).length,0);assert.equal(model(x).headline,'보존할 편집');assert.equal(x.$('#deletePersonalTemplate').disabled,true);
 });
});
test('legacy templates remain loadable and builtin canonical versions remain available',async()=>{
 const base=await setup(),doc=model(base);base.w.close();doc.headline='이전 저장 원본';doc.__kmcuTemplateFamily='notice';
 let answer='이전 양식 이름 변경';const x=await setup({prompt:()=>answer,onBoot:w=>w.localStorage.setItem(legacy,JSON.stringify({'혁신적 교수법':doc}))});await closed(x,async()=>{
  select(x,'legacy:혁신적 교수법');await click(x,'#loadPersonalTemplate');assert.equal(x.eval('current'),'notice');assert.equal(model(x).headline,'이전 저장 원본');
  x.$('#templateSelect').value='p:혁신적 교수법';x.$('#templateSelect').dispatchEvent(new x.w.Event('change'));assert.equal(x.eval('current'),'program');assert.notEqual(model(x).headline,'이전 저장 원본');
  select(x,'legacy:혁신적 교수법');await click(x,'#renamePersonalTemplate');assert.ok(JSON.parse(x.w.localStorage.getItem(legacy))[answer]);assert.equal(model(x).headline,'혁신적 교수법 신청 안내');
  await click(x,'#deletePersonalTemplate');assert.deepEqual(JSON.parse(x.w.localStorage.getItem(legacy)),{});assert.ok(x.$('#templateSelect').querySelector('option[value="p:혁신적 교수법"]'));
 });
});
test('quota failure does not change existing records or current data',async()=>{
 const x=await setup();await closed(x,async()=>{
  await save(x,'원본');const before=model(x),storage=Object.fromEntries(Object.entries(x.w.localStorage));const original=x.w.Storage.prototype.setItem;
  x.w.Storage.prototype.setItem=function(k,v){if(k.startsWith(prefix))throw new x.w.DOMException('Quota','QuotaExceededError');return original.call(this,k,v);};
  await save(x,'저장 실패');assert.match(status(x),/공간이 부족/);await save(x,'원본');assert.match(status(x),/공간이 부족/);assert.deepEqual(Object.fromEntries(Object.entries(x.w.localStorage)),storage);assert.deepEqual(model(x),before);
 });
});
test('corrupt/unknown records are untouched while valid data remains usable',async()=>{
 const invalid=prefix+'bad';const x=await setup({onBoot:w=>{w.localStorage.setItem(invalid,'{broken');w.localStorage.setItem(legacy,'{broken');}});await closed(x,async()=>{
  assert.match(status(x),/읽지 못한/);await save(x,'정상 양식');assert.equal(keys(x).length,2);assert.equal(x.w.localStorage.getItem(invalid),'{broken');assert.equal(x.w.localStorage.getItem(legacy),'{broken');
 });
});
test('blocked storage is reported without disabling the mailing editor',async()=>{
 const x=await setup({onBoot:w=>{w.Storage.prototype.getItem=function(){throw new w.DOMException('blocked','SecurityError')};}});await closed(x,async()=>{
  assert.match(status(x),/접근할 수 없습니다/);assert.equal(x.$('#savePersonalTemplate').disabled,true);assert.equal(x.$('main').inert,false);x.eval(`data.headline='여전히 편집 가능';update()`);assert.equal(model(x).headline,'여전히 편집 가능');
 });
});
test('other-tab updates refresh list; stale deletion is rejected safely',async()=>{
 const x=await setup();await closed(x,async()=>{
  await save(x,'첫 번째');const key=keys(x)[0],record=JSON.parse(x.w.localStorage.getItem(key));record.name='다른 탭 수정';x.w.localStorage.setItem(key,JSON.stringify(record));
  await click(x,'#deletePersonalTemplate');assert.ok(x.w.localStorage.getItem(key));assert.match(status(x),/다른 탭/);
  x.w.dispatchEvent(new x.w.StorageEvent('storage',{key,newValue:JSON.stringify(record)}));assert.match(x.$('#personalTemplateSelect').textContent,/다른 탭 수정/);
 });
});
test('unblurred IME/rich text is snapshotted without ending the edit session',async()=>{
 const x=await setup();await closed(x,async()=>{
  x.eval(`const n=document.createElement('span');n.dataset.editBlock='main';n.dataset.editKey='headline';n.innerHTML='<strong>입력 중인 문장</strong>';document.body.appendChild(n);previewEditSession={owner:data,node:n,target:data,key:'headline',composing:true};`);
  const original=model(x).headline;await save(x,'입력 중 저장');const stored=JSON.parse(x.w.localStorage.getItem(keys(x)[0]));assert.equal(stored.document.data.headline,'입력 중인 문장');assert.match(stored.document.data.richText,/<strong>/);assert.equal(model(x).headline,original);assert.equal(x.eval('previewEditSession.composing'),true);
 });
});
test('all built-in families remain renderable with safe final output',async()=>{
 const x=await setup();await closed(x,async()=>{
  for(const family of ['program','notice','survey']){x.eval(`newTemplate('${family}')`);await save(x,family);await click(x,'#loadPersonalTemplate');assert.equal(x.eval('current'),family);const html=x.eval('build(false)');assert.ok(html.startsWith('<!DOCTYPE html>'));assert.ok(!html.includes('personalTemplate'));assert.ok(!html.includes('contenteditable='));assert.ok(!html.includes('data-direct-row'));assert.ok(x.$('#contextEditor').hidden);}
 });
});
test('43 built-in exports match verified layout snapshots except intended card padding and link position',async()=>{
 const hashes=require('./export-hashes.json'),crypto=require('node:crypto'),x=await setup();await closed(x,async()=>{
  for(const [key,expected] of Object.entries(hashes)){
   const at=key.lastIndexOf(':'),name=key.slice(0,at),header=key.slice(at+1);
   if(['program','notice','survey'].includes(name))x.eval(`newTemplate(${JSON.stringify(name)})`);else x.eval(`loadCatalogProgram(${JSON.stringify(name)},{builtIn:true})`);
   x.eval(`data.headerChoice=${JSON.stringify(header)}`);
   // Reverse only the intended aligned-link row and the earlier padding change
   // so every other byte remains covered by the existing verified snapshots.
   const canonical=x.eval('build(false)')
    .replace(/<tr><td style="letter-spacing:-0\.35px;padding:0"><\/td><td style="letter-spacing:-0\.35px;padding:0;vertical-align:top;text-align:left;overflow-wrap:break-word;line-height:normal">([\s\S]*?)<\/td><\/tr><\/table>/g,'</table>$1')
    .replaceAll(';padding:21px 21px 14px"',';padding:21px"');
   assert.equal(crypto.createHash('sha256').update(canonical).digest('hex'),expected,key);
  }
 });
});
test('full personal menu is always visible in the removed guidance slot',async()=>{
 const x=await setup();await closed(x,async()=>{
  const panel=x.$('#personalTemplatePanel');assert.equal(panel.tagName,'SECTION');assert.equal(panel.parentElement.tagName,'ASIDE');assert.equal(panel.closest('details'),null);assert.equal(panel.querySelector('summary'),null);assert.equal(panel.closest('[hidden]'),null);
  assert.equal(x.$('.rail-help'),null);assert.equal(x.$('#railHelp').hidden,true);assert.equal(x.$('#railHelp').getAttribute('aria-hidden'),'true');assert.equal(panel.previousElementSibling,x.$('#railHelp'));assert.equal(x.$('#railHelp').previousElementSibling,x.$('#railFeedback'));
  assert.equal(x.$('#railTemplates').contains(panel),false);assert.equal(panel.querySelector('h2').textContent,'내 템플릿 저장 · 관리');
  for(const id of ['personalTemplateName','personalTemplateSaveForm','savePersonalTemplate','personalTemplateSelect','loadPersonalTemplate','renamePersonalTemplate','deletePersonalTemplate','personalTemplateStatus'])assert.ok(panel.contains(x.$('#'+id)),id);
  for(const id of ['status','draftStatus','draftRetry'])assert.ok(x.$('#railFeedback').contains(x.$('#'+id)),id);
  assert.equal(x.$('#manualCopyPanel'),null);assert.equal(x.$('#code').closest('[hidden]').id,'railHelp');
 });
});
test('successful Clipboard API copying leaves generated code hidden',async()=>{
 let copied;const x=await setup({onBoot:w=>{Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});}});await closed(x,async()=>{
  const html=x.eval('canonicalSnapshot()');await x.$('#copyHtml').onclick();assert.equal(copied,html);assert.equal(x.$('#manualCopyPanel'),null);assert.match(x.$('#status').textContent,/복사했습니다/);
 });
});
test('legacy clipboard success uses selected rendered textarea and then hides it',async()=>{
 const x=await setup();await closed(x,async()=>{
  let calls=0;x.w.document.execCommand=command=>{calls++;assert.equal(command,'copy');const code=x.$('#code');assert.equal(code.closest('[hidden]'),null);assert.equal(code.selectionStart,0);assert.equal(code.selectionEnd,code.value.length);return true;};
  await x.$('#copyHtml').onclick();assert.equal(calls,1);assert.equal(x.$('#manualCopyPanel').hidden,true);assert.equal(x.$('#railOutput').nextElementSibling,x.$('#manualCopyPanel'));assert.match(x.$('#status').textContent,/복사했습니다/);
 });
});
test('failed automatic copying reveals selected readonly code only in export area',async()=>{
 const x=await setup();await closed(x,async()=>{
  x.w.document.execCommand=()=>false;await x.$('#copyHtml').onclick();const panel=x.$('#manualCopyPanel'),code=x.$('#code');assert.equal(panel.hidden,false);assert.equal(panel.closest('[hidden]'),null);assert.equal(code.readOnly,true);assert.equal(code.selectionStart,0);assert.equal(code.selectionEnd,code.value.length);assert.equal(code.value,x.eval('canonicalSnapshot()'));assert.equal(x.$('#railOutput').nextElementSibling,panel);assert.match(x.$('#status').textContent,/직접 복사/);
  panel.querySelector('button').click();assert.equal(panel.hidden,true);assert.equal(x.w.document.activeElement,x.$('#copyHtml'));
  x.w.document.execCommand=()=>{throw Error('blocked')};await x.$('#copyHtml').onclick();assert.equal(panel.hidden,false);
  Object.defineProperty(x.w.navigator,'clipboard',{value:{writeText:async()=>{}}});await x.$('#copyHtml').onclick();assert.equal(panel.hidden,true);
 });
});
test('HTML download stays independent of removed guidance and fallback visibility',async()=>{
 const x=await setup();await closed(x,async()=>{
  x.eval('window.capturedDownload=null;download=(content,name,type)=>{window.capturedDownload={content,name,type}}');x.$('#downloadHtml').click();assert.equal(x.w.capturedDownload.content,x.eval('canonicalSnapshot()'));assert.equal(x.w.capturedDownload.name,'KMCU_메일링_완성본.html');assert.equal(x.w.capturedDownload.type,'text/html;charset=utf-8');assert.equal(x.$('#manualCopyPanel'),null);
 });
});
test('legacy information-card lists export with only a marker gutter and explicit line spacing',async()=>{
 const x=await setup();await closed(x,async()=>{
  x.eval(`data.headerChoice='none';{
   const card=data.blocks.find(b=>b.type==='card');
   const text='첫 번째 안내\\n두 번째 안내';
   card.rows[0][1]=text;
   card.richText=JSON.stringify({'row:0:1':{text,html:'<ul style="margin:4px 0 4px 20px;padding-left:24px"><li><strong>첫 번째 안내</strong></li><li>두 번째 안내</li></ul>'}});
  }`);
  const exported=x.eval('canonicalSnapshot()');
  const doc=new x.w.DOMParser().parseFromString(exported,'text/html');
  const list=[...doc.querySelectorAll('ul')].find(ul=>ul.textContent.includes('첫 번째 안내'));
  assert.ok(list);
  assert.equal(list.style.marginLeft,'0px');
  assert.equal(list.style.paddingLeft,'1.125em');
  assert.equal(list.style.listStylePosition,'outside');
  assert.equal(list.querySelectorAll('li').length,2);
  assert.equal(list.firstElementChild.style.lineHeight,'1.85');
  assert.equal(list.querySelector('strong').textContent,'첫 번째 안내');
  assert.ok(!exported.includes('[data-edit-key] ul'));
 });
});
test('card-level CTA begins in the same content column in the mail and preview',async()=>{
 const x=await setup();await closed(x,async()=>{
  for(const family of ['program','notice','survey']){
   x.eval(`newTemplate('${family}');data.headerChoice='none';data.blocks=[
    {id:id(),type:'card',title:'프로그램 개요',banner:'프로그램 개요 및 신청방법',chips:'종일 워크숍',rows:[['운영일시','1월 6일'],['신청방법','아래 웹페이지로 접속 후 신청하기'],['','']],links:[['워크숍 상세 일정 확인하기','https://example.com/apply'],['추가 자료','https://example.com/guide']]},
    {id:id(),type:'card',title:'운영 기준',banner:'운영 기준',rows:[['주의','잠시 확인','행 전용 링크','https://example.com/row']],links:[['전체 안내','https://example.com/standard']]},
    {id:id(),type:'card',title:'링크 모음',banner:'링크 모음',rows:[],links:[['자료','https://example.com/empty']]},
    {id:id(),type:'card',title:'링크 없는 카드',banner:'링크 없는 카드',rows:[['기타','추가 안내']],links:[]}
   ];update()`);
   const before=JSON.stringify(model(x));
   for(const editing of [false,true]){
    const doc=new x.w.DOMParser().parseFromString(x.eval('build('+editing+')'),'text/html');
    const cta=doc.querySelector('a[href="https://example.com/apply"]');
    const table=cta.closest('table'),linkRow=cta.closest('tr'),labelRow=[...table.rows].find(r=>r.cells[0]?.textContent==='신청방법');
    assert.equal(linkRow.cells.length,2);
    assert.equal(linkRow.cells[0].textContent,'');
    assert.equal(cta.closest('td').cellIndex,labelRow.cells[1].cellIndex);
    assert.equal(cta.closest('td').style.paddingLeft,'0px');
    assert.equal(labelRow.cells[1].style.paddingLeft,'0px');
    assert.equal(linkRow.cells[1],doc.querySelector('a[href="https://example.com/guide"]').closest('td'));
    if(editing){
     assert.equal(cta.parentElement.firstElementChild,cta);
     assert.ok(cta.parentElement.querySelector('[data-canvas-prop="resource:0"]'));
     assert.ok(cta.parentElement.querySelector('[data-direct-row="remove"]'));
    }else assert.equal(table.rows.length,3);
    for(const suffix of ['standard','empty']){
     const link=doc.querySelector('a[href="https://example.com/'+suffix+'"]');
     assert.equal(link.closest('td').querySelector('table').parentElement,link.closest('td'));
    }
    const local=doc.querySelector('a[href="https://example.com/row"]');assert.ok(local.closest('td').textContent.includes('잠시 확인'));
   }
   assert.equal(JSON.stringify(model(x)),before);
  }
 });
});
test('card export skips trailing blank lines and rows without changing saved edits or bullet spacing',async()=>{
 const x=await setup();await closed(x,async()=>{
  x.eval(`data.headerChoice='none';{
   const card=data.blocks.find(b=>b.type==='card');
   card.banner='추후 일정 안내';card.chips='';card.links=[];
   card.rows=[['심사','12/8~11\\n\\n'],['발표','첫 안내 내용\\n\\n둘째 안내 내용\\n\\n'],['','  ']];
   card.richText=JSON.stringify({'row:1:1':{text:card.rows[1][1],html:'<ul><li>첫 안내 내용</li><li><br></li><li><strong>둘째 안내 내용</strong><br></li><li>&nbsp;</li></ul><div><br></div>'}});
   data.blocks=[card];
  }`);
  const before=x.eval('JSON.stringify(data)');
  const doc=new x.w.DOMParser().parseFromString(x.eval('canonicalSnapshot()'),'text/html');
  const list=[...doc.querySelectorAll('ul')].find(ul=>ul.textContent.includes('첫 안내 내용'));
  const table=list.closest('table'),cardBody=table.closest('td');
  assert.equal(cardBody.style.paddingBottom,'14px');
  assert.equal(cardBody.style.paddingTop,'21px');
  assert.equal(table.rows.length,2);
  assert.equal(table.rows[0].cells[1].innerHTML,'12/8~11');
  assert.equal(list.children.length,3);assert.equal(list.children[1].innerHTML,'<br>');
  assert.equal(list.lastElementChild.innerHTML,'<strong>둘째 안내 내용</strong>');
  assert.equal(list.lastElementChild.style.lineHeight,'1.85');
  assert.equal(list.nextElementSibling,null);
  assert.equal(x.eval('JSON.stringify(data)'),before);
  assert.ok(x.eval('build(true)').includes('row:2:1'));
 });
});
test('refresh restores the local draft except its primary color, keeping the LMS default',async()=>{
 const {IDBFactory}=require('fake-indexeddb');
 for(const [family,primary] of [['program','#cd5251'],['survey','#cd5251'],['notice','#173b64']]){
  const db=new IDBFactory(),x=await setup({db});let saved;
  await closed(x,async()=>{
   x.eval(`newTemplate('${family}');data.headline='기존 작성 내용';data.themePrimary='#cc0000';data.themeBackground='#818f81';update()`);
   await x.eval('flushDraft()');
   saved=normalized(model(x));assert.equal(saved.themePrimary,'#cc0000');
  });
  const y=await setup({db});await closed(y,async()=>{
   assert.equal(y.eval('current'),family);assert.equal(y.eval('themeSettings().primary'),primary);
   const expected={...saved};delete expected.themePrimary;
   assert.deepEqual(normalized(model(y)),expected);
   assert.equal((await y.eval('readDraft()')).data.themePrimary,'#cc0000');
  });
 }
});
test('information card capsules keep a visible tint on custom themes in preview and export',async()=>{
 const x=await setup();await closed(x,async()=>{
  for(const family of ['program','notice']){
   x.eval(`newTemplate('${family}');data.headerChoice='none';data.themePrimary='#cd5251';data.themeBackground='#ffffff';data.blocks[0].type='card';data.blocks[0].rows=[];data.blocks[0].chips=['중식제공','새 캡슐'].join(String.fromCharCode(10));update()`);
   const tint=x.eval('themeSettings().secondaryCapsule'),surface=x.eval('themeSettings().surface');
   assert.notEqual(tint,surface);
   for(const withTools of [true,false]){
    const doc=new x.w.DOMParser().parseFromString(x.eval(`build(${withTools})`),'text/html');
    const chips=[...doc.querySelectorAll('span[style]')].filter(el=>el.style.borderRadius==='9px'&&['중식제공','새 캡슐'].includes(el.textContent.trim()));
    assert.equal(chips.length,2);
    for(const chip of chips)assert.match(chip.getAttribute('style'),new RegExp('background-color:'+tint));
   }
  }
 });
});
test('resource export removes trailing blank content and empty below-button notes',async()=>{
 const x=await setup();await closed(x,async()=>{
  x.eval(`data.headerChoice='none';const r={id:id(),type:'resources',title:'관련 자료',content:'안내자료를 확인해 주세요.'+String.fromCharCode(10).repeat(3),afterButton:' '+String.fromCharCode(10),links:[['Microsoft AI-901 자격증과정 안내자료','https://example.com/guide']]};
  r.richText=JSON.stringify({content:{text:r.content,html:'<b>안내자료</b>를 확인해 주세요.<div><br></div><div>&nbsp;</div>'},afterButton:{text:r.afterButton,html:'<div><br></div>'}});data.blocks=[r];update()`);
  const before=JSON.stringify(model(x));
  const doc=new x.w.DOMParser().parseFromString(x.eval('build(false)'),'text/html');
  const link=[...doc.querySelectorAll('a')].find(a=>a.href==='https://example.com/guide');
  const cell=link.closest('td');
  assert.equal(cell.style.paddingBottom,'12px');assert.equal(link.style.marginBottom,'0px');
  assert.equal(cell.children.length,2);assert.equal(cell.querySelectorAll('br').length,0);
  assert.equal(cell.firstElementChild.querySelector('strong').textContent,'안내자료');
  assert.ok(x.eval('build(true)').includes('data-edit-key="afterButton"'));
  x.eval("data.blocks[0].afterButton='실제 추가 안내';update()");
  const withNote=new x.w.DOMParser().parseFromString(x.eval('build(false)'),'text/html');
  assert.ok(withNote.body.textContent.includes('실제 추가 안내'));
  assert.deepEqual(JSON.parse(before).blocks[0].links,model(x).blocks[0].links);
 });
});
test('all output card types remove invisible end spacing and keep intentional body formatting',async()=>{
 const x=await setup();await closed(x,async()=>{
  x.eval(`{
   data.headerChoice='none';
   const tail=String.fromCharCode(10,10,160,8203);
   const rich='<ul><li>배정된 일자를 확인해 주세요.</li><li><strong>참여가 어려우면 미리 연락해 주세요.</strong><br></li><li>&nbsp;</li></ul><div><br></div>';
   const r='본문'+tail;
   const blocks=[
    {type:'callout',title:'기타사항',content:r},
    {type:'text',title:'일반 안내',content:'첫 문단'+String.fromCharCode(10,10)+'둘째 문단'+tail},
    {type:'noticeCard',banner:'LMS 안내',reasonTitle:'사유',reason:'시스템 점검'+tail},
    {type:'speaker',title:'강사 소개',name:'테스트 강사'+tail,content:'강사 소개 본문'+tail},
    {type:'process',title:'절차',rows:[['1단계','진행 설명'+tail]]},
    {type:'schedule',title:'일정',rows:[['14:00'+tail,'대면 교육'+tail,'강의실'+tail]]},
    {type:'card',banner:'정보 카드',rows:[['제출','제출 설명'+tail,'행 버튼','https://example.com/row']]},
    {type:'resources',title:'자료',content:'참고 자료 설명'+tail,afterButton:'버튼 아래 안내'+tail,links:[['자료 링크','https://example.com/guide']]},
    {type:'button',title:'신청',content:tail,label:'신청하기',url:'https://example.com/apply'},
    {type:'contact',title:'문의',person:'담당자 이름',phone:'012-123-4567'}
   ];
   blocks[0].richText=JSON.stringify({content:{text:r,html:rich}});
   data.blocks=blocks.map(b=>({...b,id:id()}));
  }`);
  const before=JSON.stringify(model(x));
  const doc=new x.w.DOMParser().parseFromString(x.eval('canonicalSnapshot()'),'text/html');
  const list=doc.querySelector('ul'),items=[...list.children];
  assert.equal(items.length,2);
  assert.equal(items[1].innerHTML,'<strong>참여가 어려우면 미리 연락해 주세요.</strong>');
  assert.equal(list.parentElement.lastChild,list);
  assert.equal(list.style.lineHeight,'1.85');
  assert.ok(doc.body.innerHTML.includes('첫 문단<br><br>둘째 문단'));
  for(const text of ['둘째 문단','시스템 점검','테스트 강사','강사 소개 본문','진행 설명','14:00','대면 교육','강의실','제출 설명','참고 자료 설명','버튼 아래 안내']){
   assert.ok(doc.body.textContent.includes(text),text);
   assert.ok(!doc.body.innerHTML.includes(text+'<br>'),text);
  }
  for(const suffix of ['row','guide','apply'])assert.ok(doc.querySelector('a[href="https://example.com/'+suffix+'"]'));
  const buttonOuter=doc.querySelector('a[href="https://example.com/apply"]').closest('table').closest('td');
  assert.ok(![...buttonOuter.children].some(node=>node.style.marginBottom==='16px'));
  const editing=new x.w.DOMParser().parseFromString(x.eval('build(true)'),'text/html');
  assert.equal(editing.querySelector('[data-edit-key="content"] ul').children.length,3);
  assert.equal(JSON.stringify(model(x)),before);
 });
});
test('typed bullet paragraphs become hanging-indent lists without changing adjacent copy or saved text',async()=>{
 const x=await setup();await closed(x,async()=>{
  x.eval(`data.headerChoice='none';const r={id:id(),type:'callout',title:'신청 전 확인사항',content:['먼저 확인','• 길게 작성된 첫 번째 설명입니다.','• 둘째 항목은 줄이 바뀌어도 글자에 맞아야 합니다.','기간 • 장소는 그대로'].join(String.fromCharCode(10))};data.blocks=[r];update()`);
  const before=JSON.stringify(model(x));
  for(const stage of [true,false]){
   const doc=new x.w.DOMParser().parseFromString(x.eval(`build(${stage})`),'text/html');
   const ul=[...doc.querySelectorAll('ul')].find(e=>e.textContent.includes('첫 번째'));
   assert.equal(ul.style.listStylePosition,'outside');assert.equal(ul.style.paddingLeft,'1.125em');
   assert.deepEqual([...ul.children].map(e=>e.textContent),['길게 작성된 첫 번째 설명입니다.','둘째 항목은 줄이 바뀌어도 글자에 맞아야 합니다.']);
   assert.equal(ul.firstElementChild.style.lineHeight,'1.85');assert.ok(doc.body.textContent.includes('기간 • 장소는 그대로'));
  }
  assert.equal(JSON.stringify(model(x)),before);
  assert.match(x.eval(`alignTypedBullets('<div>• <strong>강조</strong></div>')`),/<strong>강조<\/strong>/);
  const native='<ul><li>원래 목록 • 항목</li></ul>';assert.equal(x.w.alignTypedBullets(native),native);
 });
});
test('horizontal schedule merges work in every template, keep real text and survive save/reload',async()=>{
 const {IDBFactory}=require('fake-indexeddb'),db=new IDBFactory();
 const x=await setup({db});await closed(x,async()=>{
  const parsed=preview=>new x.w.DOMParser().parseFromString(x.eval(`build(${preview})`),'text/html');
  function change(option){
   const doc=parsed(true);
   const control=doc.querySelector('[aria-label="2행 가로 병합"]');assert.ok(control);
   x.w.bindDirectRows(doc);control.value=option;control.dispatchEvent(new x.w.Event('change',{bubbles:true}));
  }
  function row(){const doc=parsed(false);assert.equal(doc.querySelector('[data-schedule-merge]'),null);return [...doc.querySelectorAll('tr')].find(tr=>tr.cells[0]?.firstChild?.textContent==='기타사항');}
  for(const family of ['program','notice','survey']){
   x.eval(`newTemplate('${family}');data.headerChoice='none';data.blocks=[{id:id(),type:'schedule',title:'교육일정',rows:[['교육','1월 14일','쉐턱관'],['기타사항','총 교육시간 20시간','진행자']]}];update()`);
   change('right');let r=row();assert.equal(r.cells.length,2);assert.equal(r.cells[1].colSpan,2);assert.equal(r.cells[1].textContent,'총 교육시간 20시간');
   assert.deepEqual(model(x).blocks[0].rows[1],['기타사항','총 교육시간 20시간','진행자','right']);
   change('all');r=row();assert.equal(r.cells[0].colSpan,3);assert.match(r.cells[0].textContent,/총 교육시간 20시간/);
   change('');r=row();assert.equal(r.cells.length,3);assert.equal(r.cells[2].textContent,'진행자');
   x.eval("data.blocks[0].rows[1][2]='확정 장소';update()");
   change('right');r=row();assert.equal(r.cells[1].colSpan,2);assert.ok(r.cells[1].innerHTML.includes('<br>확정 장소'));
   change('left');r=row();assert.equal(r.cells[0].colSpan,2);assert.equal(r.cells[1].textContent,'확정 장소');
  }
  await save(x,'병합 일정표');x.eval("data.blocks[0].rows[1].splice(3,1);update()");
  await click(x,'#loadPersonalTemplate');assert.equal(model(x).blocks[0].rows[1][3],'left');
  await x.eval('flushDraft()');
 });
 const y=await setup({db});await closed(y,async()=>{assert.equal(model(y).blocks[0].rows[1][3],'left');assert.equal(model(y).blocks[0].rows[1][2],'확정 장소');});
});
test('vertical schedule merges and column widths survive save/reload without changing other cells',async()=>{
 const {IDBFactory}=require('fake-indexeddb'),db=new IDBFactory();
 const x=await setup({db});await closed(x,async()=>{
  const parsed=preview=>new x.w.DOMParser().parseFromString(x.eval('build('+preview+')'),'text/html');
  const control=(selector,value,event='change')=>{
   const doc=parsed(true),el=doc.querySelector(selector);assert.ok(el);x.w.bindDirectRows(doc);
   if(event==='click')el.click();
   else {el.value=value;el.dispatchEvent(new x.w.Event(event,{bubbles:true}));}
  };
  const cfg="[aria-label='1행 아래 행과 병합']";
  for(const family of ['program','notice','survey']){
   x.eval("newTemplate('"+family+"');data.headerChoice='none';data.blocks=[{id:id(),type:'schedule',title:'교육일정',timeLabel:'구분',rows:[['대면 교육 및 자격 시험','1차','장소 A'],['','2차','장소 B'],['기타','안내','-','right']]}];update()");
   control(cfg,'0');
   const doc=parsed(false),cell=doc.querySelector('td[rowspan="2"]');
   assert.equal(cell.textContent,'대면 교육 및 자격 시험');
   assert.equal(cell.parentElement.cells[1].textContent,'1차');
   assert.deepEqual([...cell.parentElement.nextElementSibling.cells].map(c=>c.textContent),['2차','장소 B']);
   assert.equal(doc.querySelector('[data-schedule-vertical],[data-schedule-resize]'),null);
   control(cfg,'');assert.equal(parsed(false).querySelector('[rowspan]'),null);
   control(cfg,'0');
   control('[aria-label="2행 가로 병합"]','left');
   assert.equal(parsed(false).querySelector('[rowspan]'),null);
   control('[aria-label="2행 가로 병합"]','');
   assert.equal(parsed(false).querySelector('[rowspan]'),null);
   control(cfg,'0');
   control('[data-direct-row="down"][data-direct-index="1"]',null,'click');
   assert.equal(parsed(false).querySelector('[rowspan]'),null);
   control('[data-direct-row="up"][data-direct-index="2"]',null,'click');
   control(cfg,'0');
   x.eval("data.blocks[0].columnWidths='22,48,30';update()");
   const table=parsed(false).querySelector('td[rowspan="2"]').closest('table');
   assert.deepEqual([...table.rows[0].cells].map(c=>c.style.width),['22%','48%','30%']);
  }
  await save(x,'세로 병합과 열 너비');
  x.eval("delete data.blocks[0].columnWidths;data.blocks[0].rows[0].splice(3);update()");
  await click(x,'#loadPersonalTemplate');assert.equal(model(x).blocks[0].columnWidths,'22,48,30');
  assert.equal(model(x).blocks[0].rows[0][4],'0');
  await x.eval('flushDraft()');
 });
 const y=await setup({db});await closed(y,async()=>{
  assert.equal(model(y).blocks[0].columnWidths,'22,48,30');
  assert.equal(model(y).blocks[0].rows[0][4],'0');
 });
});
(async()=>{for(const [name,fn] of cases){await fn();passed++;console.log('PASS '+name);}console.log(`${passed} suites passed`);})().catch(error=>{console.error(error);process.exitCode=1;});
