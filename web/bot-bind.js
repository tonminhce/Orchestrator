(() => {
 const content=document.getElementById('content');
 const escape=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 // Plain-text chats (Feishu, DingTalk) auto-link URLs loosely and may append
 // trailing punctuation or percent-escapes, so take the 64-hex token from the
 // fragment or query wherever it appears instead of requiring an exact value.
 const pick=v=>(String(v||'').toLowerCase().match(/[a-f0-9]{64}/)||[''])[0];
 const linked=pick(new URLSearchParams(location.hash.slice(1)).get('request'))||pick(new URLSearchParams(location.search).get('request'));
 let token=linked||sessionStorage.getItem('wecomBindingToken')||'';
 if(location.hash||location.search){history.replaceState(null,'',location.pathname);}
 if(linked){sessionStorage.setItem('wecomBindingToken',linked);}
 async function request(path,body){const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store'});const data=await response.json();if(!response.ok)throw new Error(data.error||"The request didn't finish");return data;}
 function failure(error){content.innerHTML=`<p class="error">${escape(error.message)}</p><p>Go back to the chat and send /bind to the bot to get a new link.</p>`;}
 // Shows what is being bound: channel, Bot, project and the masked sender.
 function summary(data){const rows=[['Channel',data.channelName],["Bots",data.botName],["Projects",data.projectName],["Sender",data.sender]].filter(([,v])=>v);return rows.length?`<dl id="binding-meta">${rows.map(([k,v])=>`<dt>${escape(k)}</dt><dd data-i18n-skip>${escape(v)}</dd>`).join('')}</dl>`:'';}
 async function start(){
  if(!/^[a-f0-9]{64}$/.test(token))throw new Error("This binding link is invalid");
  const auth=await request('/api/auth/current?return_url='+encodeURIComponent(location.origin+location.pathname));
  if(!auth.user||auth.user.isGuest){
   content.innerHTML='<p>Sign in to your own platform account. After signing in, the original chat sender still needs to confirm before the binding takes effect.</p><button id="login">Sign in</button><button class="secondary" id="local" hidden>Local acceptance sign-in</button>';
   document.getElementById('login').onclick=()=>{if(auth.loginUrl)location.href=auth.loginUrl;else failure(new Error("The sign-in page is unavailable"));};
   const local=await request('/api/auth/local').catch(()=>({enabled:false}));
   if(local.enabled){const button=document.getElementById('local');button.hidden=false;button.onclick=()=>request('/api/auth/local',{}).then(start).catch(failure);}
   return;
  }
  const data=await request('/api/bot-bindings/status',{token});
  if(data.status==='confirmed'){complete(data.loginName);return;}
  content.innerHTML=`${summary(data)}<p>Current platform account</p><p id="account" data-i18n-skip>${escape(auth.user.chineseName)} · ${escape(data.loginName)}</p><p>Once bound, the bot will use this account's personal credentials and project permissions to execute your commands. Please confirm this is your own account.</p><button id="claim">Confirm platform account</button><p><small>Other people in the group clicking the link will not complete the binding directly.</small></p>`;
  document.getElementById('claim').onclick=async()=>{const button=document.getElementById('claim');button.disabled=true;try{const result=await request('/api/bot-bindings/claim',{token});if(result.status==='confirmed'){complete(result.loginName);return;}content.innerHTML=`<p>Final step: confirm from the original chat sender</p><p>Copy the command below and send it back to the bot that provided the binding link. Mention @Bot in a group chat, or send it in a direct chat with the same bot.</p><code id="command">${escape(result.command)}</code><p><button id="copy">Copy confirmation command</button></p><p>This will link to <strong data-i18n-skip>${escape(result.loginName)}</strong>. Do not forward the confirmation code.</p><small>Waiting for confirmation in chat; this page will update automatically…</small>`;document.getElementById('copy').onclick=()=>navigator.clipboard.writeText(result.command).then(()=>{document.getElementById('copy').textContent="Copied";}).catch(()=>{document.getElementById('copy').textContent="Select the command above and copy it";});poll(result.loginName);}catch(error){failure(error);}};
 }
 function complete(login){sessionStorage.removeItem('wecomBindingToken');content.innerHTML=`<h2>Binding complete</h2><p>This chat account is now linked to <strong data-i18n-skip>${escape(login)}</strong>.</p><p>Go back to the bot and resend your previous request. You can unbind it in Personal settings.</p><a class="button" href="/#/settings">View Personal settings</a>`;}
 function poll(login){const timer=setInterval(async()=>{try{const data=await request('/api/bot-bindings/status',{token});if(data.status==='confirmed'){clearInterval(timer);complete(login);}}catch(error){clearInterval(timer);failure(error);}},2500);}
 start().catch(failure);
})();
