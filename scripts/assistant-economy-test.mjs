import assert from'node:assert/strict';import http from'node:http';import{once}from'node:events';
const BASE=process.env.BASE_URL;let calls=0;let captured;let mode='normal';let hold=false;let release;let count=0;
const paperNote={path:'included.tex',quote:'Evidence from the included section.',comment:'建议交代这条证据的来源。'};
let paperReplies=[];
const check=(name,value)=>{assert.ok(value,name);console.log('✓',name);count++;};
async function req(url,cookie='',method='GET',body){const r=await fetch(BASE+url,{method,headers:{cookie,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,data:await r.json().catch(()=>({})),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
const mock=http.createServer(async(r,res)=>{let text='';for await(const b of r)text+=b;captured=JSON.parse(text);calls++;if(hold){hold=false;await new Promise((r)=>{release=r;});}
const content=mode==='paper-sequence'?paperReplies.shift():mode==='malformed'?'not JSON':mode==='paper'?JSON.stringify({comments:[
 paperNote,
 {path:'unrelated.tex',quote:'This is an unrelated source.',comment:'不可写入'},
]}):JSON.stringify({suggestions:mode==='repair'?[
 {title:'修正命令拼写',detail:'补上命令名称缺少的字母。',path:'main.tex',before:'\\textb{Evidence}',after:'\\textbf{Evidence}',category:'consistency'},
]:[{title:'谨慎表达',detail:'保持结果范围。',path:'main.tex',before:'teh bounded finding',after:'the bounded finding',category:'language'},{title:'弱化结论',detail:'按范围陈述。',path:'main.tex',before:'We report',after:'We cautiously report',category:'consistency'},{title:'非上下文文件',path:'other.tex',before:'other',after:'invented'}]});
res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content},finish_reason:content===null?'length':'stop'}],usage:{prompt_tokens:123,completion_tokens:45,total_tokens:168}}));});
mock.listen(0,'127.0.0.1');await once(mock,'listening');
try{
 const owner=(await req('/api/auth/login','','POST',{email:'demo@latex.studio',password:'demo1234'})).cookie;
 const admin=(await req('/api/auth/login','','POST',{email:process.env.ADMIN_EMAIL,password:process.env.ADMIN_PASSWORD})).cookie;
 await req('/api/workspace/ai/config',admin,'PUT',{baseUrl:`http://127.0.0.1:${mock.address().port}/v1`,model:'fixture-fast-model',apiKey:'fixture-only',vision:true});
 const project=(await req('/api/projects',owner,'POST',{name:'Economy assistant fixture',template:'blank'})).data.project;const pid=project.id;const base=`/api/workspace/projects/${pid}`;
 let source='\\documentclass{article}\n\\begin{document}\n\nUnrelated phrase: teh bounded finding. '+('DO_NOT_SEND_UNRELATED_CONTENT '.repeat(6000))+'\n\nWe report teh bounded finding from cohort.\n\n\\end{document}';
 const write=async(content)=>req(`/api/projects/${pid}/file?path=main.tex`,owner,'PUT',{content});await write(source);await req(`/api/projects/${pid}/file`,owner,'POST',{path:'other.tex',content:'other private file DO_NOT_SEND_OTHER_FILE'});
 const body=()=>({useAI:true,consent:true,path:'main.tex',range:{from:source.indexOf('We report'),to:source.indexOf('We report')+10},focus:'Check this paragraph'});
 const preview=await req(base+'/review/plan',owner,'POST',body());
 check('预览不调用模型',preview.status===200&&calls===0);
 check('预览仅包含当前段落',preview.data.chars<=6000&&!preview.data.content.includes('DO_NOT_SEND'));
 const result=await req(base+'/review',owner,'POST',{...body(),planKey:preview.data.key});
 check('首次手动检查只调用一次',result.status===200&&calls===1);
 check('请求不含全文或其他文件',!JSON.stringify(captured).includes('DO_NOT_SEND'));
 check('模型输出有硬 token 上限',captured.max_completion_tokens===1200);
 check('未显式选择时不发送图片',typeof captured.messages[1].content==='string');
 check('返回服务实际报告的用量',result.data.economy.usage.totalTokens===168);
 check('模型不可定位至未发送文件',!result.data.suggestions.some((s)=>s.title==='非上下文文件'));
 const suggestion=result.data.suggestions.find((s)=>s.title==='谨慎表达');const ignored=result.data.suggestions.find((s)=>s.title==='弱化结论');
 await req(base+'/suggestions/'+ignored.id,owner,'PATCH',{status:'rejected'});
 const again=await req(base+'/review',owner,'POST',body());check('相同段落命中缓存且零新增调用',again.data.economy.cacheHit&&calls===1);
 check('复用不会复活已忽略意见',again.data.suggestions.find((s)=>s.id===ignored.id).status==='rejected');
 source='Unrelated added paragraph.\n\n'+source;await write(source);
 const shifted=await req(base+'/review',owner,'POST',body());check('其他段落修改后仍可复用同一片段',shifted.data.economy.cacheHit&&calls===1);
 const rebased=shifted.data.suggestions.find((s)=>s.id===suggestion.id);check('缓存建议重新定位到当前源码',rebased.canApply&&!rebased.stale&&source.slice(rebased.from,rebased.to)==='teh bounded finding');
 const crossMode=await req(base+'/review',owner,'POST',{...body(),automatic:true});check('手动与自动复用相同的短片段',crossMode.data.economy.cacheHit&&calls===1);
 const accepted=await req(base+'/suggestions/'+suggestion.id,owner,'PATCH',{status:'accepted'});check('缓存建议可安全应用并保留历史',accepted.data.applied===true);
 source=(await req(`/api/projects/${pid}/file?path=main.tex`,owner)).data.content;
 let automatic=await req(base+'/review',owner,'POST',{...body(),automatic:true});check('自动建议采用更小输出预算',automatic.status===200&&calls===2&&captured.max_completion_tokens===550);
 check('自动正文上限 2200 字符',JSON.parse(captured.messages[1].content).sources[0].content.length<=2200);
 const blocked=await req(base+'/review',owner,'POST',{...body(),automatic:true,focus:'Changed focus'});check('自动冷却不会再次付费调用',blocked.data.skipped&&calls===2);
 const images=await req(base+'/review',owner,'POST',{...body(),automatic:true,sendImages:true});check('自动模式不会发送图片',images.data.skipped&&calls===2);
 await req(`/api/projects/${pid}/members`,owner,'POST',{email:process.env.ADMIN_EMAIL,role:'editor'});
 mode='malformed';const bad=await req(base+'/review',admin,'POST',{...body(),focus:'Malformed fixture',actorId:'spoofed-owner'});check('异常输出不自动重试',bad.status===502&&calls===3);mode='normal';
 hold=true;release=null;const waiting=req(base+'/review',admin,'POST',{...body(),automatic:true,focus:'Delayed response'});
 for(let i=0;i<100&&!release;i++)await new Promise((r)=>setTimeout(r,20));assert.ok(release);source=source.replace('We report the bounded finding','We report updated evidence');await write(source);release();const stale=await waiting;
 check('等待期间目标段落变化会丢弃旧响应',!!stale.data.skipped&&stale.data.modelCount===0);
 check('缺少发送同意不调用模型',(await req(base+'/review',owner,'POST',{...body(),consent:false})).status===400);
 check('未登录不能查看发送范围',(await req(base+'/review/plan','','POST',body())).status===401);
 await req('/api/workspace/ai/config',admin,'PUT',{baseUrl:`http://127.0.0.1:${mock.address().port}/v1`,model:'fixture-fast-model',tokenLimitField:'max_tokens'});
 check('管理员可切换兼容输出参数',(await req('/api/workspace/ai/config',admin)).data.tokenLimitField==='max_tokens');
 const repairEmail='repair-fixture@latex.studio', repairPassword='RepairFixture42!';
 await req('/api/auth/register','','POST',{email:repairEmail,name:'Repair fixture',password:repairPassword});
 const pending=(await req('/api/admin/users?status=pending',admin)).data.users.find(u=>u.email===repairEmail);
 await req('/api/admin/users/'+pending.id+'/review',admin,'POST',{status:'active'});
 const repairUser=(await req('/api/auth/login','','POST',{email:repairEmail,password:repairPassword})).cookie;
 await req('/api/projects/'+pid+'/members',owner,'POST',{email:repairEmail,role:'editor'});
 source=['\\documentclass{article}','\\begin{document}','DO_NOT_SEND_DISTANT_TEXT',...Array(8).fill('Ordinary context.'),'\\textb{Evidence}','\\end{document}'].join('\n');
 source=source.replace('DO_NOT_SEND_DISTANT_TEXT','% DO_NOT_SEND_DISTANT_TEXT');
 await write(source);
 const tools=(await req('/api/system/engines',repairUser)).data.engines || [];
 const engine=tools.find(t=>t.id==='latexmk')?.id;
 const compile=()=>req('/api/projects/'+pid+'/compile',repairUser,'POST',{engine,force:true,clean:true});
 const initial=engine?await compile():null;
 const problem=initial?.data.errors?.find(error=>error.line===12 && /Undefined control sequence/i.test(error.message));
 if(engine) check('真实编译日志定位到待修复命令',!initial.data.ok&&!!problem);
 const repair={useAI:true,consent:true,path:'main.tex',compileProblem:{message:problem?.message||'Undefined control sequence.',line:12}};
 const repairPreview=await req(base+'/review/plan',repairUser,'POST',repair);
 check('编译修复预览只包含报错和附近源码',repairPreview.status===200&&repairPreview.data.scope==='compile-repair'&&repairPreview.data.content.includes('\\textb')&&!repairPreview.data.content.includes('DO_NOT_SEND'));
 const countBefore=calls;
 check('编译修复需先预览，缺宏包走环境提示',(await req(base+'/review',repairUser,'POST',repair)).status===400&&
  (await req(base+'/review/plan',repairUser,'POST',{...repair,compileProblem:{line:12,message:"LaTeX Error: File \x60algorithm.sty' not found."}})).status===400&&calls===countBefore);
 mode='repair';
 const proposed=await req(base+'/review',repairUser,'POST',{...repair,planKey:repairPreview.data.key});
 const fix=proposed.data.suggestions?.find(s=>s.title==='修正命令拼写');
 check('模型收到编译诊断，写回前先生成可预览建议',fix?.canApply&&calls===countBefore+1&&
  JSON.parse(captured.messages[1].content).compilerError.message===repair.compileProblem.message&&
  (await req('/api/projects/'+pid+'/file?path=main.tex',repairUser)).data.content===source);
 const applied=await req(base+'/suggestions/'+fix.id,repairUser,'PATCH',{status:'accepted'});
 check('接受修复只改目标 LaTeX 片段',applied.data.applied===true&&
  (await req('/api/projects/'+pid+'/file?path=main.tex',repairUser)).data.content===source.replace('\\textb{Evidence}','\\textbf{Evidence}'));
 if(engine) check('写回 AI 建议后真实重新编译成功',(await compile()).data.ok===true);
 if (engine) {
  await write(source);
  const advice = await req(base+'/review',repairUser,'POST',{...repair,engine:'wasm-pdftex',autoCompileRepair:true,planKey:repairPreview.data.key});
  check('无法试编译时给文字建议且不写回源码',advice.data.repair?.applied===false&&!!advice.data.repair?.detail&&
   (await req('/api/projects/'+pid+'/file?path=main.tex',repairUser)).data.content===source);
  const result = await req(base+'/review',repairUser,'POST',{...repair,engine,autoCompileRepair:true,planKey:repairPreview.data.key});
  check('试编译通过的最小修复自动写回并保留其他源码',result.data.repair?.applied===true&&
   (await req('/api/projects/'+pid+'/file?path=main.tex',repairUser)).data.content===source.replace('\\textb{Evidence}','\\textbf{Evidence}'));
  check('自动修复后实际编译成功',(await compile()).data.ok===true);
 }
 const paper='\\documentclass{article}\n\\begin{document}\n\\input{included}\n\\end{document}';
 await write(paper);
 await req('/api/projects/'+pid+'/file',owner,'POST',{path:'included.tex',content:'Evidence from the included section.'});
 await req('/api/projects/'+pid+'/file',owner,'POST',{path:'unrelated.tex',content:'This is an unrelated source.'});
 const plan=await req(base+'/paper-review/plan',owner);
 check('全文批注包括论文引用文件而不包含无关草稿',plan.data.files.includes('included.tex')&&!plan.data.files.includes('unrelated.tex'));
 mode='paper';
 async function reviewPaper(plan){
  const job=await req(base+'/paper-review',owner,'POST',{consent:true,fingerprint:plan.fingerprint});
  assert.equal(job.status,202);
  for(let i=0;i<50;i++){
   const state=(await req(base+'/paper-review/'+job.data.id,owner)).data;
   if(state.status!=='running')return state;
   await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Paper review did not finish');
 }
 const state=await reviewPaper(plan.data);
 const comments=(await req('/api/projects/'+pid+'/comments',owner)).data.comments || [];
 check('AI 批注定位到引用文件并且完全保留原文',state.status==='done'&&state.count===1&&
  comments.some(c=>c.path==='included.tex'&&c.from===0&&c.body.startsWith('【AI 建议】'))&&
  (await req('/api/projects/'+pid+'/file?path=main.tex',owner)).data.content===paper&&
  (await req('/api/projects/'+pid+'/file?path=included.tex',owner)).data.content==='Evidence from the included section.');
 mode='paper-sequence';
 const recovered={...paperNote,comment:'请注明实验使用的基线。'};
 paperReplies=[null,'<think>Review complete</think>\n以下是批注：\n```json\n'+JSON.stringify([recovered])+'\n```\n'];
 let before=calls;
 const retried=await reviewPaper(plan.data);
 check('截断的响应自动重试，并读取夹有说明与代码围栏的批注',retried.status==='done'&&retried.count===1&&retried.failed===0&&calls===before+2&&
  captured.messages[0].content.includes('previous attempt')&&captured.max_tokens===3200&&plan.data.maxCalls===2);
 const bare={...paperNote,comment:'请说明实验基线的选择依据。'};
 paperReplies=['批注如下：'+JSON.stringify({comments:[bare]})+'\n以上。'];
 before=calls;
 const wrapped=await reviewPaper(plan.data);
 check('带自然语言前后缀的合法批注一次通过',wrapped.status==='done'&&wrapped.count===1&&calls===before+1);
 const longPaper=paper.replace('\\input{included}',('Ordinary context.\n'.repeat(1140))+'\\input{included}');
 await write(longPaper);
 const split=(await req(base+'/paper-review/plan',owner)).data;
 assert.equal(split.calls,2);
 paperReplies=['{"comments":[','invalid',JSON.stringify({comments:[{...paperNote,comment:'请补充样本的选择条件。'}]})];
 const partial=await reviewPaper(split);
 check('单块两次失败后继续下一块并保留已定位的批注',partial.status==='done'&&partial.failed===1&&partial.done===2&&partial.count===1&&paperReplies.length===0);
 paperReplies=['{"comments":[','invalid'];
 await write(paper);
 const failed=await reviewPaper(plan.data);
 check('全部分块失败时提示重新生成且不新增批注',failed.status==='error'&&failed.failed===1&&failed.count===0&&paperReplies.length===0);
 console.log(`Assistant economy integration: ${count}/${count} passed`);
}finally{release?.();await new Promise((r)=>mock.close(r));}
