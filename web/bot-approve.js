(() => {
 const content=document.getElementById('content');
 const escape=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 // The draft ID travels in the fragment; chat clients may append punctuation.
 const pick=v=>(String(v||'').toLowerCase().match(/[a-f0-9]{32}/)||[''])[0];
 const linked=pick(new URLSearchParams(location.hash.slice(1)).get('draft'));
 const id=linked||sessionStorage.getItem('botApproveDraft')||'';
 if(linked){sessionStorage.setItem('botApproveDraft',linked);history.replaceState(null,'',location.pathname);}
 async function request(path,method,body){const response=await fetch(path,{method:method||'GET',headers:method?{'Content-Type':'application/json'}:{},body:method?JSON.stringify(body||{}):undefined,credentials:'same-origin',cache:'no-store'});const data=await response.json().catch(()=>({}));if(!response.ok&&!data.draft)throw new Error(data.error||'Request did not complete');return response.ok?data:Object.assign(data.draft,{notice:data.error});}
 function failure(error){content.innerHTML=`<p class="error">${escape(error.message)}</p><p>Return to chat and submit the request again.</p>`;}
 const labels={pending:'Awaiting confirmation',executing:'Running',executed:'Executed',failed:'Partially or completely failed',needs_review:'Interrupted, needs review',expired:'Expired',cancelled:'Cancelled'};
 const copy=(zh,en)=>typeof window.lfT==='function'?window.lfT(zh,en):en;
 function meta(d){const when=d.status==='pending'?new Date(d.expiresAt).toLocaleString():'';const rows=[['Bot',d.botName,true],['Project',d.projectName,true],['Status',labels[d.status]||d.status,false],['Expires at',when,false]].filter(([,v])=>v);return `<dl>${rows.map(([k,v,skip])=>`<dt>${escape(k)}</dt><dd${skip?' data-i18n-skip':''}>${escape(v)}</dd>`).join('')}</dl>`;}
 function render(d){
  const ops=`<ol>${(d.operations||[]).map(o=>{const line=String(o).replace(/^\d+\.\s*/,'');return `<li>${escape(line)}</li>`;}).join('')}</ol>`;
  const results=d.results?.length?`<p>Execution results</p><ol>${d.results.map(r=>`<li class="${/^(Done|Started):/i.test(r)?'ok':'error'}">${escape(r)}</li>`).join('')}</ol>`:'';
  const notice=d.notice?`<p class="error">${escape(d.notice)}</p>`:d.reason?`<p class="${d.status==='needs_review'?'error':''}">${escape(d.reason)}</p>`:'';
  if(d.status==='pending'){
   // New requirements: pick the LOOP and whether to start it right away.
   // The first option is the project default (empty value), like the
   // requirement form on the platform.
   const options=i=>`<option value="" ${i.workflowId?'':'selected'} data-i18n-skip>${copy(`Project default LOOP (${escape(i.defaultWorkflowName||'Source default')})`,`Project default LOOP (${escape(i.defaultWorkflowName||'Source default')})`)}</option>`+(d.workflows||[]).map(w=>`<option value="${escape(w.id)}" ${w.id===i.workflowId?'selected':''} data-i18n-skip>${escape(w.name)}</option>`).join('');
   // The repository: the project default first (empty value), then the
   // project's repositories. Shown when the project has any.
   const repos=d.repositories||[];
   const repoOptions=i=>`<option value="" ${i.repositoryId?'':'selected'}${i.defaultRepositoryName?' data-i18n-skip':''}>${i.defaultRepositoryName?copy(`Project default repository (${escape(i.defaultRepositoryName)})`,`Project default repository (${escape(i.defaultRepositoryName)})`):'No repository bound (project default not set)'}</option>`+repos.map(r=>`<option value="${escape(r.id)}" ${r.id===i.repositoryId?'selected':''} data-i18n-skip>${escape(r.name)}</option>`).join('');
   const repoField=i=>repos.length?`<label>Repository<br><select class="repo">${repoOptions(i)}</select></label>`:'';
   const sops=(d.newIssues||[]).length?`<p>${copy(`${repos.length?'Repository and ':''}LOOP for new requirements`,`${repos.length?'Repository and ':''}LOOP for new requirements`)}</p>${d.newIssues.map(i=>`<div class="sop" data-index="${i.index}"><strong data-i18n-skip>${escape(i.title)}</strong>${repoField(i)}<label>LOOP<br><select class="wf">${options(i)}</select></label><label><input type="checkbox"> Start this LOOP immediately after creating</label></div>`).join('')}`:'';
   content.innerHTML=`${meta(d)}<p>The bot will perform the following actions using your platform account and project permissions:</p>${ops}${sops}${notice}<p><button id="confirm">Confirm & run</button> <button class="secondary" id="cancel">Cancel</button></p><small>Each confirmation link can only be used once; repeated clicks will not re-run the actions.</small>`;
   const choice=el=>{const c={index:Number(el.dataset.index),workflowId:el.querySelector('select.wf').value,start:el.querySelector('input[type=checkbox]').checked};const repo=el.querySelector('select.repo');if(repo)c.repositoryId=repo.value;return c;};
   document.getElementById('confirm').onclick=()=>act('confirm',{choices:[...content.querySelectorAll('.sop')].map(choice)});
   document.getElementById('cancel').onclick=()=>act('cancel');
   return;
  }
  content.innerHTML=`${meta(d)}${ops}${notice}${results}${d.status==='executing'?'<small>Running, the page will refresh automatically…</small>':''}<p><a class="button" href="/#/dashboard">Back to platform</a></p>`;
  if(d.status==='executing')setTimeout(()=>load().catch(failure),2500);
 }
 async function act(kind,body){content.querySelectorAll('button').forEach(b=>b.disabled=true);try{render(await request(`/api/bot-drafts/${id}/${kind}`,'POST',body))}catch(error){failure(error)}}
 async function load(){render(await request(`/api/bot-drafts/${id}`))}
 async function start(){
  if(!/^[a-f0-9]{32}$/.test(id))throw new Error('Invalid confirmation link');
  const auth=await request('/api/auth/current?return_url='+encodeURIComponent(location.origin+location.pathname));
  if(!auth.user||auth.user.isGuest){
   content.innerHTML='<p>Sign in with the platform account linked to your chat account to confirm.</p><button id="login">Sign in to platform</button>';
   document.getElementById('login').onclick=()=>{if(auth.loginUrl)location.href=auth.loginUrl;else failure(new Error('Sign-in entry is unavailable'));};
   return;
  }
  await load();
 }
 start().catch(failure);
})();
