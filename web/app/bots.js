function loadBotModels(){return window.AgentFlowAssistantModels?.load?.()||Promise.resolve()}
function botModelPickerHTML(){return `<div class="feature-model-picker" id="botModelPicker">${globalThis.AgentFlowAssistantModels?.featurePickerHTML('model')||''}</div>`}
// Project-scoped enterprise chat notifications.
const botUI={projectId:'',items:[],deliveries:[],selected:null,sessions:[],query:'',loading:false,error:'',busy:false,busyAction:'',revision:0,tab:'list',step:1,recordsTab:'deliveries',interactionBotId:'',interaction:null,interactionLoading:false,interactionError:'',testResult:'',flashId:'',motion:null,animations:[],shownCount:null,shownError:'',watchTimer:0,watchCount:0,deletingId:''};
const BOT_TABS=['list','edit','records'],BOT_STEPS=[[1,"Enter credentials"],[2,"Choose a target chat"],[3,"Send a test"]],BOT_TENANT_STEPS=[[1,"Enter credentials"],[2,"Confirm the organization"],[3,"Notification recipient"]];
// Channels: WeCom keeps the three-step notification setup; Feishu replaces
// target selection with enterprise confirmation followed by a bound member
// who passed a trial proactive send.
const BOT_CHANNELS={wecom:{name:'WeCom',app:'Bot ID',secret:'Secret',appHint:"WeCom bot ID",ready:true},feishu:{name:'Feishu',app:'App ID',secret:'App Secret',appHint:"Feishu custom app App ID (starts with cli_)",ready:true},dingtalk:{name:'DingTalk',app:'Client ID',secret:'Client Secret',appHint:"DingTalk internal app Client ID (AppKey)",ready:true},telegram:{name:'Telegram',app:'Bot username or ID',secret:'Bot Token',appHint:"@BotFather username (e.g. orqestra_factory_bot)",ready:true}};
const BOT_TENANT={awaiting_confirmation:["Organization not confirmed",'warn'],locked:["Organization confirmed",'success'],conflict:["Organization conflict",'error']};
function botChannel(bot){return BOT_CHANNELS[bot?.channel]?bot.channel:'wecom'}
function botChannelLabel(id){return (BOT_CHANNELS[id]||BOT_CHANNELS.wecom).name}
function botChannelInfo(bot){return BOT_CHANNELS[botChannel(bot)]}
function botUsesChatTargetFlow(bot){const ch=botChannel(bot);return ch==='wecom'||ch==='telegram'}
function botSteps(bot){return botUsesChatTargetFlow(bot)?BOT_STEPS:BOT_TENANT_STEPS}
function botNewKey(){return (crypto.randomUUID?.()||String(Date.now())+Math.random().toString(16).slice(2)).replace(/-/g,'').slice(0,32)}
// In-progress states breathe; terminal states stay still.
const BOT_LIVE_STATES=['pending','sending','connecting','reconnecting','queued','running','ready'];
const BOT_CONNECTION={connected:["Connected",'success'],connecting:["Connecting",'info'],reconnecting:["Reconnecting",'info'],error:["Connection error",'error'],offline:["Offline",'neutral']};
const BOT_MESSAGE={queued:["Waiting",'info'],running:["Working",'info'],ready:["Waiting for a reply",'info'],sending:["Sending",'info'],replied:["Replied",'success'],reply_failed:["Reply failed",'error'],reply_unknown:["Delivery not confirmed",'warn'],cancelled:["Cancelled",'neutral']};
const BOT_TERMINAL_REASON={undelivered_exhausted:"Several sends failed",rejected:"Rejected by the platform",delivery_unknown:"The platform didn't confirm delivery",window_expired:"Outside the platform dedup window",route_expired:"The session reply authorization expired",bot_disabled:"The bot is disabled",bot_deleted:"The bot was deleted",bot_disabled_during_send:"Disabled while sending",bot_deleted_during_send:"Deleted while sending"};
function botTypeLabel(type){return type==='group'?'Group chat':'Direct chat'}
function botHealthLabel(health){return ({ready:"Message permission is available",unchecked:"Not checked",error:"Connection error",awaiting_authorization:"Needs authorization again"})[health]||"Not checked"}
// The delivery row compares the rendered badge with this label, so it returns the rendered English label directly.
function botStatusLabel(status){return ({pending:'Waiting to send',sending:'Sending',sent:'Sent',failed:'Send failed',send_unknown:'Delivery not confirmed',awaiting_authorization:'Waiting for authorization',target_unavailable:'Chat unavailable',cancelled:'Cancelled',expired:'Expired'})[status]||status}
function filteredBotSessions(items,query){const text=String(query||'').trim().toLocaleLowerCase();return(items||[]).filter(chat=>!text||String(chat.name||'').toLocaleLowerCase().includes(text))}
function canCreateBot(){if(!state.authRequired||!state.currentUser||isPlatformAdmin())return true;const user=Number(state.currentUser.id),project=currentProject();return Number(project?.ownerId)===user||(project?.members||[]).some(m=>Number(m.userId)===user&&m.role!=='viewer')}
function canManageBot(bot){
 if(!state.authRequired||!state.currentUser||isPlatformAdmin())return true;
 const user=Number(state.currentUser.id),project=currentProject();
 return Number(bot?.ownerId)===user||Number(project?.ownerId)===user||(project?.members||[]).some(m=>Number(m.userId)===user&&m.role==='maintainer');
}
function botStepAllowed(bot,step){if(!botUsesChatTargetFlow(bot))return step===1||(step===2&&!!bot?.id)||(step===3&&!!bot?.id&&bot?.tenantState==='locked');return step===1||(step===2&&!!bot?.id)||(step===3&&!!bot?.id&&!!bot?.target&&!bot._targetChanged)}
function botStepDone(bot,step){if(!botUsesChatTargetFlow(bot))return step===1?!!bot?.id:step===2?bot?.tenantState==='locked':step===3&&!!bot?.target?.verifiedAt&&!bot._targetChanged;return step===1?!!bot?.id:step===2?botStepAllowed(bot,3):false}
function botStoredBot(bot){return bot?.id?botUI.items.find(b=>b.id===bot.id):null}
function botCredentialsDirty(bot){const stored=botStoredBot(bot);if(!stored)return !!bot;const modelID=value=>(value||'').replace(/^codebuddy:/,'');return !!bot._secret||(bot.name||'')!==(stored.name||'')||(bot.botId||'')!==(stored.botId||'')||modelID(bot.model)!==modelID(stored.model)||!!bot.enabled!==!!stored.enabled||!!bot.interactionEnabled!==!!stored.interactionEnabled||botWriteApproval(bot)!==botWriteApproval(stored)||(bot._tenantKey!==undefined&&bot._tenantKey.trim()!==(stored.tenantExpected||''))||(bot._cardTemplateId!==undefined&&bot._cardTemplateId.trim()!==(stored.cardTemplateId||''))}
// Legacy WeCom records without the field keep automatic execution.
function botWriteApproval(bot){return bot?.writeApproval||(botChannel(bot)==='wecom'&&bot?.id?'auto':'readonly')}

function botIcon(name){return `<span class="bot-icon" data-bot-icon="${name}" aria-hidden="true"></span>`}
// Harness StatusBadge: in-progress states breathe, settled states carry a glyph so colour is never the only cue.
const BOT_BADGE_GLYPHS={success:'check',error:'alert',warn:'user',info:'clock',neutral:'minus'};
const BOT_BADGE_OVERRIDES={unchecked:'clock',cancelled:'close',expired:'clock'};
function botBadgeIcon(tone,state){return BOT_BADGE_OVERRIDES[state]||BOT_BADGE_GLYPHS[tone]||'minus'}
// The vendored Harness set has no plain minus, so it is drawn inline with the same stroke.
function botGlyphHTML(name){return name==='minus'?'<span class="bot-icon hui-badge-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 12h12"/></svg></span>':`<span class="bot-icon hui-badge-glyph" data-bot-icon="${name}" aria-hidden="true"></span>`}
function botBadge(label,tone,live,state){tone=tone||'neutral';return `<span class="hui-badge" data-size="sm" data-tone="${tone}">${live?'<span class="hui-lamp" aria-hidden="true"><i></i></span>':botGlyphHTML(botBadgeIcon(tone,state))}<span class="hui-badge-label">${escapeHTML(label)}</span></span>`}
function botStatusTone(status){return ({sent:'success',failed:'error',target_unavailable:'error',awaiting_authorization:'warn',send_unknown:'warn',pending:'info',sending:'info'})[status]||'neutral'}
function botStatusBadge(status){return botBadge(botStatusLabel(status),botStatusTone(status),BOT_LIVE_STATES.includes(status),status)}
function botHealthBadge(health){return botBadge(botHealthLabel(health),({ready:'success',error:'error',awaiting_authorization:'warn'})[health]||'neutral',false,health||'unchecked')}
function botEnabledBadge(enabled){return botBadge(enabled?"Enabled":"Disabled",enabled?'success':'neutral',false)}
function botTenantBadge(state){const [label,tone]=BOT_TENANT[state]||BOT_TENANT.awaiting_confirmation;return botBadge(label,tone,false,state)}
function botConnectionBadge(connection){const [label,tone]=BOT_CONNECTION[connection]||[connection,'neutral'];return botBadge('Chat connection · '+label,tone,BOT_LIVE_STATES.includes(connection),connection)}
function botMessageBadge(status){const [label,tone]=BOT_MESSAGE[status]||[status,'neutral'];return botBadge(label,tone,BOT_LIVE_STATES.includes(status),status)}
function botBusyLabel(action,icon,label,busyLabel){return botUI.busy&&botUI.busyAction===action?`<span class="bot-icon bot-spin" data-bot-icon="spinner" aria-hidden="true"></span>${busyLabel}`:`${icon?botIcon(icon):''}${label}`}

// Only list and records are tabs; editing swaps the panel head for a breadcrumb (botCrumbHTML).
function botTabsHTML(tab,count){
 const n=Number(count)||0,on=tab==='records'?'records':'list';
 const item=(id,label,extra='')=>`<button type="button" role="tab" aria-selected="${on===id}" class="${on===id?'active':''}" data-bot-tab="${id}" ${botUI.busy&&tab!==id?'aria-disabled="true"':''}><span>${label}</span>${extra}</button>`;
 return `<div class="bot-tabs" role="tablist" aria-label="Channel management">${item('list',"Bots",n?`<span class="bot-tab-count sliding-tab-count" data-bot-count>${n}</span>`:'')}${item('records',"Records")}</div>`;
}
function botCrumbHTML(bot){
 const stored=botStoredBot(bot),manage=!!bot.id&&canManageBot(bot),current=bot.id?escapeHTML(stored?.name||bot.name||"Untitled bot"):"New bot";
 return `<nav class="bot-crumbs" aria-label="Breadcrumb"><button type="button" class="bot-crumb-link" data-bot-back ${botUI.busy?'disabled':''}>${botIcon('robot')}<span>Bots</span></button>${botIcon('chevron-right')}<span class="bot-crumb-current" aria-current="page">${current}</span></nav><span class="bot-head-spacer"></span>${manage?`<button type="button" class="button small danger-outline" id="botDelete" ${botUI.busy?'disabled':''}>${botIcon('trash')}Delete Bot</button>`:''}`;
}
function botPanelHeadHTML(){
 if(botUI.tab==='edit'&&botUI.selected)return `<div class="bot-panel-head is-crumb">${botCrumbHTML(botUI.selected)}</div>`;
 const loading=botUI.loading;
 return `<div class="bot-panel-head">${botTabsHTML(botUI.tab,botUI.items.length)}<span class="bot-head-spacer"></span><button type="button" class="hui-icon-btn" data-bot-refresh title="Refresh" aria-label="Refresh" ${loading?'disabled':''}>${loading?'<span class="bot-icon bot-spin" data-bot-icon="spinner" aria-hidden="true"></span>':botIcon('refresh')}</button></div>`;
}
function botTargetHTML(target){return target?`<span class="bot-target"><span class="bot-chip">${botTypeLabel(target.type)}</span><span class="bot-target-name">${escapeHTML(target.name)}</span></span>`:'<span class="bot-target is-empty">No target chat selected yet</span>'}
function botRowHTML(bot){
 const id=escapeHTML(bot.id),name=escapeHTML(bot.name),manage=canManageBot(bot),chatFlow=botUsesChatTargetFlow(bot);
 const target=chatFlow||bot.target?botTargetHTML(bot.target):`<span class="bot-target">${botTenantBadge(bot.tenantState)}</span>`;
 const model=globalThis.AgentFlowAssistantModels?.concreteModelId(bot.model)??bot.model;
 const sub=[botChannel(bot)==='wecom'?'':escapeHTML(botChannelLabel(bot.channel)),escapeHTML(bot.tenantName||''),escapeHTML(model||''),bot.interactionEnabled?({readonly:"Chat enabled (read-only)",confirm:"Chat enabled (confirm on the web)"}[botWriteApproval(bot)]||"Chat enabled"):''].filter(Boolean).join(' · ');
 return `<tr data-bot-row="${id}"><td><div class="bot-row-main"><span class="bot-glyph">${botIcon('robot')}</span><span class="bot-row-text"><b class="bot-row-name">${name}</b><small class="bot-row-sub">${sub}</small><small class="bot-row-target">${target}</small></span></div></td><td class="bot-col-target">${target}</td><td>${botEnabledBadge(bot.enabled)}</td><td class="bot-col-sub">${botHealthBadge(bot.health)}</td><td class="bot-col-actions"><div class="bot-row-actions"><button type="button" class="hui-icon-btn" data-bot-edit="${id}" aria-label="Edit ${name}" title="Edit">${botIcon('edit')}</button>${manage?`<button type="button" class="hui-icon-btn is-danger" data-bot-delete="${id}" aria-label="Delete ${name}" title="Delete">${botIcon('trash')}</button>`:''}</div></td></tr>`;
}
function botListHTML(items){
 if(!items?.length)return botGuideHTML();
 return `<div class="bot-table-wrap"><table class="bot-table bot-list-table"><thead><tr><th>Name</th><th class="bot-col-target">Target chat</th><th>Status</th><th class="bot-col-sub">Connection health</th><th class="bot-col-actions"><span class="bot-sr">Actions</span></th></tr></thead><tbody>${items.map(botRowHTML).join('')}</tbody></table></div>`;
}
function botGuideHTML(){
 const project=typeof currentProject==='function'?currentProject():null;
 const steps=[["① Enter credentials","Name, Bot ID and Secret"],["② Choose a conversation","Bind a direct or group chat"],["③ Send a test","Confirm messages arrive"]];
 return `<div class="bot-guide"><div class="bot-guide-icon">${botIcon('robot')}</div><h2>Send task updates to your chat channels</h2><p class="muted">No bots yet. Finish setup in three steps, then select this Bot in LOOP settings or AI scheduled tasks.</p><ol>${steps.map(([title,text],i)=>`<li style="--i:${i}"><b>${title}</b><span>${text}</span></li>`).join('')}</ol>${project?.name?`<p class="muted">Current project: ${escapeHTML(project.name)}</p>`:''}<button type="button" class="button primary" data-bot-new ${canCreateBot()?'':'disabled'}>${botIcon('plus')}Add bot</button></div>`;
}
function botStepsHTML(bot,step){
 const steps=botSteps(bot);
 return `<div class="bot-steps" style="--bot-progress:${(step-1)/Math.max(1,steps.length-1)}"><div class="bot-step-track" aria-hidden="true"><i></i></div>${steps.map(([n,label])=>{const done=n!==step&&botStepDone(bot,n);return `<button type="button" class="bot-step${n===step?' active':''}${done?' done':''}" data-bot-step="${n}" ${botStepAllowed(bot,n)&&!botUI.busy?'':'disabled'} ${n===step?'aria-current="step"':''}><span class="bot-step-n">${done?botIcon('check-draw'):n}</span><span class="bot-step-label">${label}</span></button>`}).join('')}</div>`;
}
function botEditTabHTML(bot){
 if(!bot)return botListHTML(botUI.items);
 const manage=!bot.id||canManageBot(bot),step=botUI.step;
 const chatFlow=botUsesChatTargetFlow(bot);
 const pane=step===2?(chatFlow?botTargetPaneHTML(bot,manage):botTenantPaneHTML(bot,manage)):step===3?(chatFlow?botTestPaneHTML(bot,manage):botPushTargetPaneHTML(bot,manage)):botCredentialPaneHTML(bot,manage);
 return `<div class="bot-editor">${botStepsHTML(bot,step)}<div class="bot-step-fold"><div class="bot-step-pane" data-bot-pane="${step}">${pane}</div></div>${!manage?'<p class="muted bot-hint">Only the creator or a project admin can edit credentials and target chats.</p>':''}</div>`;
}
function botChannelFieldHTML(bot){
 if(bot.id)return `<label>${'Channel'}<span class="bot-channel-fixed"><span class="bot-chip">${escapeHTML(botChannelLabel(bot.channel))}</span><small class="muted">Cannot be changed after creation</small></span></label>`;
 return `<label>${'Channel'}<select class="select" name="channel">${Object.entries(BOT_CHANNELS).map(([id,c])=>`<option value="${id}" ${botChannel(bot)===id?'selected':''} ${c.ready?'':'disabled'}>${escapeHTML(botChannelLabel(id))}${c.ready?'':"(in development)"}</option>`).join('')}</select></label>`;
}
function botWriteFieldHTML(bot){
 const mode=botWriteApproval(bot);
 // Feishu and DingTalk: writes only through web confirmation.
 if(botChannel(bot)!=='wecom')return `<label>${'Permissions'}<select class="select" name="writeApproval"><option value="readonly" ${mode==='readonly'?'selected':''}>${'Read-only queries'}</option><option value="confirm" ${mode==='confirm'?'selected':''}>${'Confirm on the web (the sender confirms on the platform first)'}</option></select></label>`;
 return `<label>${'Permissions'}<select class="select" name="writeApproval"><option value="readonly" ${mode==='readonly'?'selected':''}>${'Read-only queries'}</option><option value="confirm" ${mode==='confirm'?'selected':''}>${'Confirm on the web (the sender confirms on the platform first)'}</option><option value="auto" ${mode==='auto'?'selected':''}>${'Run automatically (writes with the sender’s access)'}</option></select></label>`;
}
function botCredentialPaneHTML(bot,manage){
 const c=botChannelInfo(bot),plaintext=bot.credentialFormat==='plaintext';
 return (bot.id?'':botCredentialPreparationHTML(bot))+`<form id="botForm" novalidate><fieldset ${!manage||botUI.busy?'disabled':''}><div class="bot-fields"><label>Name<input class="input" name="name" required maxlength="80" value="${escapeHTML(bot.name)}" placeholder="e.g. Engineering progress alerts"></label>${botChannelFieldHTML(bot)}<label>${escapeHTML(c.app)}<input class="input" name="botId" required maxlength="191" value="${escapeHTML(bot.botId)}" autocomplete="off" placeholder="${escapeHTML(c.appHint)}" ${bot.id&&botChannel(bot)!=='wecom'?'readonly':''}></label><label>${escapeHTML(c.secret)}<input class="input" name="secret" type="password" value="${escapeHTML(bot._secret||'')}" maxlength="512" ${bot.id?'':'required'} autocomplete="new-password" placeholder="${escapeHTML(bot.secretConfigured?'Configured. Leave blank to keep it, or enter a replacement.':('Enter '+c.secret))}">${plaintext?'<small class="bot-record-error">Secret is still stored in legacy format; waiting for admin encryption migration.</small>':''}</label>${botCorpFieldHTML(bot)}<div class="bot-model-field"><span>Executor & model</span>${botModelPickerHTML()}<small class="muted">${'Used for chat replies and completion reports. Chats use the credentials of the sender’s linked platform account; LOOP reports use the credentials of whoever ran it.'}</small></div>${botWriteFieldHTML(bot)}<label class="bot-check"><input name="enabled" type="checkbox" role="switch" ${bot.enabled?'checked':''}>${'Enable this bot'}</label><label class="bot-check"><input name="interactionEnabled" type="checkbox" role="switch" ${bot.interactionEnabled?'checked':''}>${'Enable chat'}</label></div><p class="muted bot-hint">${botChannel(bot)==='wecom'?'On the first chat, follow the bot’s prompt to link your platform account. New direct and group chats get their own context. Send /new to start a new conversation.':botChannel(bot)==='dingtalk'?'Handles text messages that @ the bot in direct and group chats. Saving checks the credentials; the organization is confirmed automatically when the first message matches the CorpId.':'Handles text messages that @ the bot in direct and group chats. Saving checks the credentials; after the first message arrives, confirm the organization in step 2.'}</p><div class="bot-save-row"><button type="submit" class="button primary">${botBusyLabel('save','','Save and continue',"Saving…")}</button></div></fieldset></form>`;
}
function botCredentialPreparationHTML(bot){
 const instructions={
  wecom:'In WeCom administration, create an intelligent bot, enable the API long connection, and copy its Bot ID and Secret.',
  feishu:'In Feishu Open Platform, create a self-built enterprise app, add the bot capability, and copy its App ID and App Secret from Credentials & Basic Info.',
  dingtalk:'In DingTalk Open Platform, create an internal enterprise app, enable the bot’s Stream mode, and prepare the Client ID, Client Secret, and CorpId.',
  telegram:'Create a bot with @BotFather and enter its username/ID plus Bot Token. Uses Telegram getUpdates long-polling (works inside private networks/VPNs without a public webhook) and supports Forum Topics (chatId:threadId) and Inline Keyboard approvals.',
 };
 return `<p class="muted bot-hint">${instructions[botChannel(bot)]} <a href="https://github.com/tonminhce/Orchestrator/blob/main/docs/im-channels.md" target="_blank" rel="noopener noreferrer">${'Setup guide'}</a></p>`;
}
// DingTalk: the administrator enters the expected CorpId; it can be
// corrected until the first matching message locks it.
function botCorpFieldHTML(bot){
 if(botChannel(bot)!=='dingtalk')return '';
 const locked=bot.tenantState==='locked',value=bot._tenantKey??bot.tenantExpected??'';
 return `<label>${'Organization CorpId'}<input class="input" name="tenantKey" ${bot.id?'':'required'} maxlength="191" autocomplete="off" value="${escapeHTML(value)}" placeholder="${'The CorpId under “Organization info” in the DingTalk admin console (starts with ding)'}" ${locked?'readonly':''}><small class="muted">${locked?'Organization confirmed. To change it, create a new configuration.':'Confirmed automatically when the first direct message comes from this organization; otherwise processing stops and a conflict is shown.'}</small></label><label>${'Interactive card template ID (optional)'}<input class="input" name="cardTemplateId" maxlength="128" autocomplete="off" value="${escapeHTML(bot._cardTemplateId??bot.cardTemplateId??'')}" placeholder="${'A template ID published under Developer console → Card platform'}"><small class="muted">${'When set, pending and failed notifications are sent as cards with buttons to approve, retry or send back. Leave it empty for text notifications. See the guide for template variables.'}</small></label>`;
}
// Enterprise confirmation: the candidate comes from the first trusted event
// of the authenticated connection; the platform query is shown alongside.
function botTenantPaneHTML(bot,manage){
 if(botChannel(bot)==='dingtalk')return botDingTalkTenantPaneHTML(bot,manage);
 const info=botUI.tenant?.botId===bot.id?botUI.tenant:null,candidate=bot.tenantCandidate,state=bot.tenantState||'awaiting_confirmation';
 const queried=info?.queried?`${escapeHTML(info.queried.tenantName||'No name returned')} · ${escapeHTML(info.queried.tenantKey||'No organization ID returned')}`:info?.queryError?`<span class="bot-record-error">${escapeHTML(info.queryError)}</span>`:'<span class="muted">Loading…</span>';
 const match=candidate&&info?.queried?.tenantKey?(candidate.tenantKey===info.queried.tenantKey?'<span class="bot-chip">Matches platform lookup</span>':'<span class="bot-record-error">Does not match platform lookup; please verify</span>'):'';
 let body;
 if(state==='locked')body=`<p>${'Confirmed organization: '}<b data-i18n-skip>${escapeHTML(bot.tenantName||'')}</b> <code>${escapeHTML(bot.tenantKey||'')}</code></p><p class="muted bot-hint">${'Only messages from this organization are accepted. To change the app or organization, create a new configuration.'}</p><div class="bot-save-row"><button type="button" class="button primary" data-bot-step="3" ${botUI.busy?'disabled':''}>${'Next: notification recipient'}</button></div>`;
 else if(state==='conflict')body=`<p class="bot-record-error">${`Messages arrived from two different organizations: <code>${escapeHTML(candidate?.tenantKey||'')}</code> and <code>${escapeHTML(candidate?.conflict||'')}</code>. Check the app’s release scope, then rediscover.`}</p><div class="bot-save-row"><button type="button" class="button ghost" id="botTenantRediscover" ${manage&&!botUI.busy?'':'disabled'}>${botBusyLabel('tenant','refresh',"Rediscover","Working…")}</button></div>`;
 else if(!candidate)body='<p>Waiting for the first message. Have a test member send a direct message to the bot in Feishu; the candidate organization will appear here once received.</p><p class="muted bot-hint">Before confirmation, the bot only replies with an "organization confirmation in progress" notice and will not handle requests.</p>';
 else body=`<p>${'Candidate organization ID: '}<code>${escapeHTML(candidate.tenantKey)}</code> ${match}</p><p class="muted bot-hint">${`From a message received at ${escapeHTML(new Date(candidate.receivedAt).toLocaleString())}. Once confirmed, only messages from this organization are accepted.`}</p><div class="bot-save-row"><button type="button" class="button primary" id="botTenantConfirm" ${manage&&!botUI.busy?'':'disabled'}>${botBusyLabel('tenant','check','Confirm organization','Confirming…')}</button><button type="button" class="button ghost" id="botTenantRediscover" ${manage&&!botUI.busy?'':'disabled'}>Rediscover</button></div>`;
 return `<div class="bot-summary"><span class="muted">Status</span><span>${botTenantBadge(state)}</span><span class="muted">${'Platform lookup'}</span><span>${queried}</span></div>${body}<div class="bot-save-row"><button type="button" class="hui-icon-btn" id="botTenantRefresh" title="Refresh" aria-label="${'Refresh organization info'}">${botIcon('refresh')}</button><button type="button" class="button ghost" data-bot-back ${botUI.busy?'disabled':''}>${'Back to list'}</button></div>`;
}
function botDingTalkTenantPaneHTML(bot,manage){
 const state=bot.tenantState||'awaiting_confirmation',candidate=bot.tenantCandidate;
 let body;
 if(state==='locked')body=`<p>${`Confirmed organization <code>${escapeHTML(bot.tenantKey||'')}</code>. Only messages from it are accepted.`}</p><p class="muted bot-hint">${'To change the app or organization, create a new configuration.'}</p><div class="bot-save-row"><button type="button" class="button primary" data-bot-step="3" ${botUI.busy?'disabled':''}>${'Next: notification recipient'}</button></div>`;
 else if(state==='conflict')body=`<p class="bot-record-error">${`A message came from organization <code>${escapeHTML(candidate?.conflict||'')}</code>, which doesn’t match the entered CorpId <code>${escapeHTML(bot.tenantExpected||'')}</code>. Processing stopped.`}</p><p class="muted bot-hint">${'Check it, then correct the CorpId in step 1 and save, or click “Rediscover” to check the next message.'}</p><div class="bot-save-row"><button type="button" class="button ghost" id="botTenantRediscover" ${manage&&!botUI.busy?'':'disabled'}>${botBusyLabel('tenant','refresh',"Rediscover","Working…")}</button></div>`;
 else body=`<p>${`Waiting for the first message. Have a test member send the bot a direct message in DingTalk. If it comes from <code>${escapeHTML(bot.tenantExpected||'')}</code>, the organization is confirmed automatically and the message is handled normally.`}</p>`;
 return `<div class="bot-summary"><span class="muted">Status</span><span>${botTenantBadge(state)}</span><span class="muted">${'Entered CorpId'}</span><span><code>${escapeHTML(bot.tenantExpected||'')}</code></span></div>${body}<div class="bot-save-row"><button type="button" class="hui-icon-btn" id="botTenantRefresh" title="Refresh" aria-label="${'Refresh organization info'}">${botIcon('refresh')}</button><button type="button" class="button ghost" data-bot-back ${botUI.busy?'disabled':''}>${'Back to list'}</button></div>`;
}
function botTargetPaneHTML(bot,manage){
 const changed=!!bot._targetChanged,isTelegram=botChannel(bot)==='telegram';
 const hint=isTelegram
  ? `Send <code>/start</code> to <b>${escapeHTML(bot.tenantName||bot.botId||'your Telegram bot')}</b> (or add it to your team group and send any message), then click <b>Refresh chats</b> — or paste a Chat ID / Topic ID (<code>-100123456:42</code>) directly below.`
  : 'Shows only recent chats the bot can currently notify. If a target is missing, interact with the Bot in WeCom first and then refresh.';
 const directInput=isTelegram?`<div class="bot-telegram-direct" style="display:flex;gap:8px;align-items:center;margin:8px 0"><input class="input mono" id="botTelegramDirectId" type="text" placeholder="Direct Chat ID or Topic ID (e.g. -1001234567890 or -1001234567890:42)" value="${escapeHTML(bot.target?.id||'')}"><button type="button" class="button ghost small" id="botTelegramApplyId">Use ID</button></div>`:'';
 return `<fieldset ${!manage||botUI.busy?'disabled':''}><div class="bot-bar"><b>Target chat</b><button type="button" class="button ghost small" id="botRefreshSessions" ${bot.id?'':'disabled'}>${botBusyLabel('sessions','refresh',"Refresh chats","Refreshing…")}</button></div><p class="muted bot-hint">${hint}</p><div class="bot-current">${bot.target?`Current target: <span class="bot-chip">${botTypeLabel(bot.target.type)}</span> ${escapeHTML(bot.target.name)}<button type="button" class="button ghost small" id="botClearTarget">Clear target</button>`:"No target conversation bound"}</div>${directInput}<input class="input" id="botSessionSearch" type="search" placeholder="Search fetched contacts or group names" value="${escapeHTML(botUI.query)}"><div id="botSessionList" class="bot-sessions">${botSessionHTML()}</div><div class="bot-save-row"><button type="button" class="button primary" id="botSaveTarget" ${changed||bot.target?'':'disabled'}>${changed?botBusyLabel('target','',"Save target conversation","Saving…"):"Next"}</button></div></fieldset>`;
}
// Feishu/DingTalk notifications go to a member who bound a platform account
// in a private chat with this Bot; saving sends a trial message first.
function botPushTargetPaneHTML(bot,manage){
 const changed=!!bot._targetChanged,verified=!!bot.target?.verifiedAt&&!changed,name=botChannelInfo(bot).name;
 const current=bot.target?`${'Current recipient: '}<span data-i18n-skip>${escapeHTML(bot.target.name)}</span> ${verified?`<span class="bot-chip">${'Trial sent'}</span>`:`<span class="bot-record-error">${'Not verified or unlinked. Send a trial again.'}</span>`}<button type="button" class="button ghost small" id="botClearTarget">Clear</button>`:"No notification recipient selected";
 const result=botUI.testResult?`<div class="bot-result-fold"><div class="bot-result" role="status">${botIcon('check-draw')}<span>${`Trial message sent to ${escapeHTML(botUI.testResult)}. Check Records → Deliveries.`}</span></div></div>`:'';
 return `<fieldset ${!manage||botUI.busy?'disabled':''}><div class="bot-bar"><b>Notification recipient</b><button type="button" class="button ghost small" id="botRefreshSessions" ${bot.id?'':'disabled'}>${botBusyLabel('sessions','refresh',"Refresh members","Refreshing…")}</button></div><p class="muted bot-hint">${`Only members who have a direct chat with this bot in ${escapeHTML(botChannelLabel(bot.channel))} and have linked their account are listed. Saving first sends them a trial message and saves once the platform confirms delivery. LOOP completion, failure and pending notifications go to them as direct messages. Notifications still send when chat is turned off.`}</p><div class="bot-current">${current}</div><input class="input" id="botSessionSearch" type="search" placeholder="Search members" value="${escapeHTML(botUI.query)}"><div id="botSessionList" class="bot-sessions">${botSessionHTML()}</div>${result}<div class="bot-save-row"><button type="button" class="button primary" id="botSaveTarget" ${changed?'':'disabled'}>${bot.target?botBusyLabel('target','send',"Send a trial and save","Sending trial…"):botBusyLabel('target','',"Save","Saving…")}</button><button type="button" class="button ghost" id="botSendTest" ${verified&&bot.enabled&&!botUI.busy?'':'disabled'}>${botBusyLabel('test','send',"Send the trial again","Sending…")}</button><button type="button" class="button ghost" data-bot-back ${botUI.busy?'disabled':''}>${'Back to list'}</button></div></fieldset>`;
}
function botTestPaneHTML(bot,manage){
 const ready=!!(bot.enabled&&bot.target);
 const result=botUI.testResult?`<div class="bot-result-fold"><div class="bot-result" role="status">${botIcon('check-draw')}<span>${`Test notification sent to ${escapeHTML(botUI.testResult)}. Check Records → Deliveries.`}</span></div></div>`:'';
 return `<div class="bot-summary"><span class="muted">Bot</span><b>${escapeHTML(bot.name)}</b><span class="muted">Target chat</span><span>${bot.target?`${botTypeLabel(bot.target.type)} · ${escapeHTML(bot.target.name)}`:"No target conversation bound"}</span><span class="muted">Status</span><span>${botEnabledBadge(bot.enabled)}</span></div>${bot.enabled?'':'<p class="muted bot-hint">Bot is disabled. Go back to step ① to enable and save it before sending a test.</p>'}${result}<div class="bot-save-row"><button type="button" class="button primary" id="botSendTest" ${manage&&ready&&!botUI.busy?'':'disabled'}>${botBusyLabel('test','send',"Send a test notification","Sending…")}</button><button type="button" class="button ghost" data-bot-back ${botUI.busy?'disabled':''}>Done, back to list</button></div>`;
}
function botSessionHTML(){
 const chats=filteredBotSessions(botUI.sessions,botUI.query);
 if(!botUI.sessions.length){const ch=botChannel(botUI.selected);return ch==='telegram'?'<p class="muted bot-empty">No chats discovered yet. Send <code>/start</code> to your bot in Telegram (or add it to a group and send any message), then click Refresh chats — or enter a Chat ID above.</p>':ch==='wecom'?'<p class="muted bot-empty">Click Refresh to fetch available chats; if the list is empty, interact with the Bot first.</p>':'<p class="muted bot-empty">Click Refresh to fetch members; if the list is empty, ask members to send "link account" to the Bot in a direct chat first.</p>'}
 if(!chats.length)return '<p class="muted bot-empty">No matching chats. Try another name.</p>';
 return '<span class="bot-session-hl" aria-hidden="true"></span>'+chats.map(chat=>`<label class="bot-session"><input type="radio" name="targetId" value="${escapeHTML(chat.id)}" ${botUI.selected?.target?.id===chat.id?'checked':''}><span><b>${escapeHTML(chat.name||"Unnamed chat")}</b><small>${escapeHTML(chat.lastMessageTime||'')}</small></span><span class="bot-chip">${chat.verifiedAt?'Trial sent · ':''}${botTypeLabel(chat.type)}</span></label>`).join('');
}
function botRecordTabsHTML(active){const item=(id,label)=>{const on=id==='interactions'?active==='interactions':active!=='interactions';return `<button type="button" role="tab" aria-selected="${on}" class="${on?'active':''}" data-bot-records="${id}">${label}</button>`};return `<div class="bot-record-tabs" role="tablist" aria-label="Record types">${item('deliveries',"Delivery records")}${item('interactions',"Conversation history")}</div>`}
function botRecordsHTML(){
 const deliveries=botUI.recordsTab!=='interactions';
 return `<div class="bot-subbar">${botRecordTabsHTML(botUI.recordsTab)}${deliveries?'<span class="bot-subbar-hint">Keeps the latest 100 entries</span>':''}</div><div class="bot-record-pane">${deliveries?botDeliveryHTML():botInteractionPanelHTML()}</div>`;
}
function botDeliveryExtraHTML(item){
 const followUp=item.eventType==='waiting_reminder'&&item.status==='pending'&&!item.attempts&&item.nextAttemptAt;
 const due=followUp?escapeHTML(new Date(item.nextAttemptAt).toLocaleString()):'';
 return `${due?`<small class="bot-source-label" data-i18n-data>${`Scheduled for ${due}`}</small>`:''}${item.reportModel?`<small class="bot-source-label">${escapeHTML(item.reportModel)}</small>`:''}${item.reportError?`<small class="bot-record-error">${escapeHTML(item.reportError)}</small>`:''}${item.lastError?`<small class="bot-record-error">${escapeHTML(item.lastError)}</small>`:''}`;
}
// send_unknown: the administrator checks the chat, then confirms receipt or
// sends again (a new generation and key).
function botDeliveryActionHTML(item){const bot=botUI.items.find(b=>b.id===item.botId);if(!bot||!canManageBot(bot)||item.contentSource==='invalid'||item.contentSource==='purged')return '';const id=escapeHTML(item.id);if(item.status==='send_unknown')return `<button type="button" class="button small hui-btn-soft" data-delivery-confirm="${id}">${botIcon('check')}${'Confirm received'}</button><button type="button" class="button small hui-btn-soft" data-delivery-retry="${id}">${botIcon('refresh')}${'Resend'}</button>`;return ['failed','awaiting_authorization','target_unavailable'].includes(item.status)?`<button type="button" class="button small hui-btn-soft" data-delivery-retry="${id}">${botIcon('refresh')}${'Retry'}</button>`:''}
function botDeliveryHTML(){
 if(!botUI.deliveries.length)return '<p class="bot-empty">No delivery records yet. Once an Agent step triggers a notification, its status appears here.</p>';
 return `<div class="bot-table-wrap"><table class="bot-table bot-record-table"><thead><tr><th>Time</th><th class="bot-col-sub">Bot</th><th class="bot-col-sub">Target chat</th><th>Source / Trigger</th><th>Status</th><th></th></tr></thead><tbody>${botUI.deliveries.map(item=>{const bot=botUI.items.find(b=>b.id===item.botId);return `<tr data-delivery-row="${escapeHTML(item.id)}"><td class="bot-nowrap bot-time">${escapeHTML(new Date(item.createdAt).toLocaleString())}</td><td class="bot-col-sub">${escapeHTML(bot?.name||"Deleted bot")}</td><td class="bot-col-sub">${escapeHTML(item.targetName)}</td><td>${escapeHTML(item.sourceName||'')}<small class="bot-source-label">${escapeHTML(({schedule_job:"Scheduled task",assistant_task:"AI assistant task",run:"Flows"})[item.sourceType]||"Flows")} · ${escapeHTML(({succeeded:"Done",failed:"Failed",waiting:"Needs a person",waiting_reminder:'Overdue approval reminder',test:"Test notification"})[item.eventType]||item.eventType)}</small>${item.contentSource&&item.contentSource!=='template'?`<small class="bot-source-label">${escapeHTML(({ai:'AI content',simulated_ai:'Simulated AI content',result_fallback:'Execution result fallback',context_fallback:'Status summary fallback',invalid:'Invalid content format',fallback:'Standard message fallback',purged:"Body removed after the retention period"})[item.contentSource]||item.contentSource)}</small>`:''}</td><td data-delivery-status>${botStatusBadge(item.status)}<span data-delivery-extra>${botDeliveryExtraHTML(item)}</span></td><td class="bot-nowrap" data-delivery-action>${botDeliveryActionHTML(item)}</td></tr>`}).join('')}</tbody></table></div>`;
}
function botInteractionBots(){return botUI.items.filter(bot=>canManageBot(bot))}
function botInteractionPanelHTML(){
 const bots=botInteractionBots();
 if(!bots.length)return '<p class="bot-empty">No Bots with viewable conversations. Only the creator or a project admin can view conversation history.</p>';
 const bot=bots.find(b=>b.id===botUI.interactionBotId)||bots[0],data=botUI.interaction,connection=data?.connection?.state||'offline';
 const messages=(data?.messages||[]).filter(m=>m.action!=='notification').slice(0,12);
 const count=data?`<span class="bot-subbar-hint">${`Recent chats · ${data.conversations?.length||0}`}</span>`:'';
 const body=botUI.interactionError?`<p class="bot-record-error">${escapeHTML(botUI.interactionError)}</p>`:!data&&botUI.interactionLoading?botSkeletonHTML(2):messages.map(m=>`<div class="bot-entry"><div class="bot-entry-meta"><small>${escapeHTML(new Date(m.createdAt).toLocaleString())} · ${escapeHTML(m.senderId||'')}</small>${botMessageBadge(m.status)}</div><p>${m.bodyPurgedAt?'<span class="muted">Message body cleared after retention period</span>':escapeHTML(m.content||m.action||'')}</p>${m.terminalReason&&BOT_TERMINAL_REASON[m.terminalReason]?`<small class="bot-source-label">${escapeHTML(BOT_TERMINAL_REASON[m.terminalReason])}${m.receiptSource==='manual'?' · Manually confirmed':''}</small>`:m.receiptSource==='manual'?'<small class="bot-source-label">Receipt manually confirmed</small>':''}${m.lastError?`<small class="bot-record-error">${escapeHTML(m.lastError)}</small>`:''}${m.reply?`<p class="bot-entry-reply">${escapeHTML(m.reply.slice(0,240))}</p>`:''}${botInteractionActionsHTML(m,bot)}</div>`).join('')||'<p class="bot-empty">No conversation history yet</p>';
 return `<div class="bot-conv"><div class="bot-conv-bar"><span class="bot-interaction-pick"><label><span class="bot-sr">Bot</span><select class="select" id="botInteractionBot" aria-label="Select Bot">${bots.map(b=>`<option value="${escapeHTML(b.id)}" ${b.id===bot.id?'selected':''} data-i18n-skip>${escapeHTML(b.name)}</option>`).join('')}</select></label>${botConnectionBadge(connection)}</span><span class="bot-head-spacer"></span>${count}<button type="button" class="hui-icon-btn" id="botRefreshInteractions" title="Refresh conversation history" aria-label="Refresh conversation history" ${botUI.interactionLoading?'disabled':''}>${botUI.interactionLoading?'<span class="bot-icon bot-spin" data-bot-icon="spinner" aria-hidden="true"></span>':botIcon('refresh')}</button></div>${data?.connection?.lastError?`<p class="bot-record-error">${escapeHTML(data.connection.lastError)}</p>`:''}${body}</div>`;
}
// Manual handling of a reply whose delivery is unknown or failed. The
// action key makes a repeated click return the same result.
function botInteractionActionsHTML(m,bot){
 if(!canManageBot(bot))return '';
 const id=escapeHTML(m.id),buttons=[];
 // Text removed by the retention cleanup cannot be sent again.
 if(m.bodyPurgedAt)return '';
 if(m.status==='reply_unknown')buttons.push(`<button type="button" class="button small hui-btn-soft" data-interaction-confirm="${id}">${botIcon('check')}${'Confirm received'}</button>`);
 if((m.status==='reply_unknown'||m.status==='reply_failed')&&m.terminalReason!=='route_expired'&&!String(m.terminalReason||'').startsWith('bot_deleted'))buttons.push(`<button type="button" class="button small hui-btn-soft" data-interaction-resend="${id}">${botIcon('refresh')}${'Resend'}</button>`);
 // An expired DingTalk reply can go out as a proactive private message to
 // its original sender once that member passed a trial send.
 if(botChannel(bot)==='dingtalk'&&m.status==='reply_failed'&&m.terminalReason==='route_expired')buttons.push(m.pushResendAvailable?`<button type="button" class="button small hui-btn-soft" data-interaction-push-resend="${id}">${botIcon('send')}${'Send via direct message'}</button>`:`<button type="button" class="button small hui-btn-soft" data-interaction-push-verify="${escapeHTML(m.senderId||'')}">${botIcon('send')}${'Send trial to sender'}</button>`);
 return buttons.length?`<div class="bot-entry-actions">${buttons.join('')}</div>`:'';
}
async function botInteractionAction(id,kind,button){
 if(kind==='resend'&&!await afConfirm({message:"Sending again delivers the saved reply once more, so the recipient may see a duplicate. Continue?",confirmText:"Send again"}))return;
 if(kind==='push-resend'&&!await afConfirm({message:"The session reply authorization expired. Sending a direct message delivers the saved reply to the original sender. Continue?",confirmText:"Send as a direct message"}))return;
 button.disabled=true;
 try{
  await api(`/api/bot-interactions/${encodeURIComponent(id)}/${kind}`,{method:'POST',body:JSON.stringify({actionKey:botNewKey(),reason:kind==='resend'?"Sent again from the record":kind==='push-resend'?"The session reply expired; sent as a direct message from the record":''})});
  toast(kind==='confirm'?"Marked as received":"Queued to send again",'ok');loadBotInteractions();
 }catch(e){toast(e.message,'err');button.disabled=false}
}
async function botVerifySender(sender,button){
 const bot=botInteractionBots().find(b=>b.id===botUI.interactionBotId)||botInteractionBots()[0];if(!bot)return;
 button.disabled=true;
 try{await api(`/api/notification-bots/${encodeURIComponent(bot.id)}/targets/verify`,{method:'POST',body:JSON.stringify({targetId:sender})});toast("The trial send worked. You can send a direct message now.",'ok');loadBotInteractions()}
 catch(e){toast(e.message,'err');button.disabled=false}
}
function botSkeletonHTML(rows=3){return `<div class="bot-skeleton-rows" aria-hidden="true">${'<div class="bot-skeleton"></div>'.repeat(rows)}</div>`}
function botLoadingShell(){return `<section class="bot-panel" data-bot-panel="${botUI.tab}">${botPanelHeadHTML()}<div class="bot-panel-body is-loading" role="status" aria-label="Loading bots">${botSkeletonHTML()}</div></section>`}

// One-shot motion: state transitions register an intent, the next render consumes it.
// Ordinary re-renders (typing, busy toggles, background refreshes) carry no intent and never replay entrances.
function botMotion(kind,payload=true){(botUI.motion||(botUI.motion={}))[kind]=payload}
function botReducedMotion(){return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches}
function botToken(name,fallback){const host=document.querySelector('#botsContent');return (host&&getComputedStyle(host).getPropertyValue(name).trim())||fallback}
function botEase(name){return botToken('--bot-'+name,'ease')}
function botDuration(name){return parseFloat(botToken('--bot-t-'+name,'280ms'))||280}
function botTrack(animation){botUI.animations.push(animation);animation.finished?.then(()=>{botUI.animations=botUI.animations.filter(a=>a!==animation)},()=>{});return animation}
function botCancelMotion(){botUI.animations.splice(0).forEach(a=>{try{a.cancel()}catch{}})}
function botPlayIcon(svg){if(!svg)return;svg.dataset.iconMotion='idle';requestAnimationFrame(()=>{if(!svg.isConnected)return;svg.dataset.iconMotion='once';setTimeout(()=>{if(svg.dataset.iconMotion==='once')svg.dataset.iconMotion='idle'},1500)})}
function renderBotIcons(host){const icons=window.AgentFlowHarnessIcons;if(icons)host.querySelectorAll('[data-bot-icon]').forEach(el=>icons.render(el,el.dataset.botIcon))}
function botPlaceSessionHighlight(host){
 const list=host.querySelector('#botSessionList'),hl=list?.querySelector('.bot-session-hl');if(!hl)return;
 const label=list.querySelector('input[name="targetId"]:checked')?.closest('.bot-session');
 if(!label){hl.style.opacity='0';delete hl.dataset.y;return}
 hl.style.opacity='1';hl.style.height=label.offsetHeight+'px';hl.style.transform=`translateY(${label.offsetTop}px)`;hl.dataset.y=label.offsetTop;
}
function botFoldOpen(el){
 if(!el?.animate)return;const height=el.offsetHeight;el.classList.add('is-folding');
 const animation=botTrack(el.animate([{height:'0px',opacity:0},{height:height+'px',opacity:1}],{duration:botDuration('fold'),easing:botEase('fold')}));
 const done=()=>el.classList.remove('is-folding');animation.onfinish=done;animation.oncancel=done;
}
function botAnimateStep(host,{dir,from},oldHeight){
 const span=Math.max(1,botSteps(botUI.selected).length-1);
 host.querySelector('.bot-step-pane')?.classList.add(dir>0?'bot-enter-r':'bot-enter-l');
 const fill=host.querySelector('.bot-step-track i'),fold=host.querySelector('.bot-step-fold');
 if(fill?.animate&&from)botTrack(fill.animate([{width:`${(from-1)/span*100}%`},{width:`${(botUI.step-1)/span*100}%`}],{duration:botDuration('indicator'),easing:botEase('spring')}));
 if(!fold?.animate||!oldHeight)return;
 const height=fold.offsetHeight;if(Math.abs(height-oldHeight)<2)return;
 fold.classList.add('is-folding');
 const animation=botTrack(fold.animate([{height:oldHeight+'px'},{height:height+'px'}],{duration:botDuration('fold'),easing:botEase('fold')}));
 const done=()=>fold.classList.remove('is-folding');animation.onfinish=done;animation.oncancel=done;
}
function botAnimateErrorExit(host,text){
 const ghost=document.createElement('div');ghost.className='bot-message-bar bot-error is-folding';ghost.setAttribute('aria-hidden','true');ghost.textContent=text;host.prepend(ghost);
 const style=getComputedStyle(ghost);if(!ghost.animate){ghost.remove();return}
 const animation=botTrack(ghost.animate([{height:ghost.offsetHeight+'px',marginBottom:style.marginBottom,opacity:1},{height:'0px',paddingTop:'0px',paddingBottom:'0px',marginBottom:'0px',opacity:0}],{duration:botDuration('fold'),easing:botEase('exit')}));
 const done=()=>ghost.remove();animation.onfinish=done;animation.oncancel=done;
}
function applyBotMotion(host,motion,before){
 botPlaceSessionHighlight(host);
 const count=botUI.items.length,bump=!botUI.loading&&botUI.shownCount!==null&&botUI.shownCount!==count;
 if(!botUI.loading)botUI.shownCount=count;
 const error=botUI.error;botUI.shownError=error;
 if(botReducedMotion())return;
 const add=(el,name)=>el?.classList.add(name),stagger=(items,name)=>items.forEach((el,i)=>{el.style.setProperty('--i',Math.min(i,7));el.classList.add(name)});
 if(bump)add(host.querySelector('[data-bot-count]'),'bump');
 if(motion.tab!==undefined)add(host.querySelector('.bot-panel-body'),motion.tab>0?'bot-enter-r':motion.tab<0?'bot-enter-l':'bot-enter-f');
 if(motion.rows){stagger(host.querySelectorAll('.bot-panel tbody tr'),'bot-row-in');const guide=host.querySelector('.bot-guide');if(guide){guide.classList.add('bot-guide-in');botPlayIcon(guide.querySelector('.bot-guide-icon svg'))}}
 if(motion.flash)add([...host.querySelectorAll('[data-bot-row]')].find(row=>row.dataset.botRow===motion.flash),'bot-row-flash');
 if(motion.records)add(host.querySelector('.bot-record-pane'),'bot-enter-f');
 if(motion.entries)stagger(host.querySelectorAll('.bot-entry'),'bot-entry-in');
 if(motion.sessions)stagger(host.querySelectorAll('.bot-session'),'bot-row-in');
 if(motion.step)botAnimateStep(host,motion.step,before.fold);
 if(motion.check)add(host.querySelector(`[data-bot-step="${motion.check}"] .bot-step-n`),'draw');
 if(motion.result){const fold=host.querySelector('.bot-result-fold');botFoldOpen(fold);add(fold?.querySelector('.bot-result'),'draw')}
 const hl=host.querySelector('.bot-session-hl');
 if(motion.pick&&hl?.animate&&before.hl!==undefined&&hl.dataset.y!==undefined&&Number(hl.dataset.y)!==before.hl)botTrack(hl.animate([{transform:`translateY(${before.hl}px)`},{transform:`translateY(${hl.dataset.y}px)`}],{duration:botDuration('select'),easing:botEase('flow')}));
 if(error&&!before.error)botFoldOpen(host.querySelector('.bot-message-bar.bot-error'));
 else if(!error&&before.error)botAnimateErrorExit(host,before.error);
}
function botShake(inputs){
 inputs.forEach(input=>{input.classList.remove('bot-shake');input.setAttribute('aria-invalid','true');void input.offsetWidth;input.classList.add('bot-shake')});
 inputs[0]?.focus({preventScroll:true});
}
function botCollapseRow(row){
 if(!row?.animate||botReducedMotion())return Promise.resolve();
 const duration=botDuration('fold'),easing=botEase('fold'),animations=[];
 for(const cell of row.children){
  const style=getComputedStyle(cell),inner=document.createElement('div');inner.className='bot-collapse';inner.append(...cell.childNodes);cell.append(inner);
  animations.push(inner.animate([{height:inner.offsetHeight+'px'},{height:'0px'}],{duration,easing,fill:'forwards'}),cell.animate([{paddingTop:style.paddingTop,paddingBottom:style.paddingBottom},{paddingTop:'0px',paddingBottom:'0px',borderBottomColor:'transparent'}],{duration,easing,fill:'forwards'}));
 }
 animations.push(row.animate([{opacity:1},{opacity:0}],{duration:botDuration('exit'),easing:botEase('exit'),fill:'forwards'}));
 return Promise.allSettled(animations.map(a=>botTrack(a).finished)).then(()=>{});
}

function botResetProject(){
 clearTimeout(botUI.watchTimer);
 Object.assign(botUI,{items:[],deliveries:[],selected:null,sessions:[],query:'',tab:'list',step:1,recordsTab:'deliveries',interactionBotId:'',interaction:null,interactionLoading:false,interactionError:'',testResult:'',flashId:'',motion:null,shownCount:null,watchTimer:0,watchCount:0,tenant:null});
}
function botReconcileSelection(fresh){
 const selected=botUI.selected;
 if(selected?.id){
  const stored=botUI.items.find(b=>b.id===selected.id);
  if(!stored){botUI.selected=null;botUI.step=1;botUI.testResult='';if(botUI.tab==='edit')botUI.tab='list'}
  else if(fresh){botUI.selected=structuredClone(stored);if(!botStepAllowed(botUI.selected,botUI.step))botUI.step=1}
 }
 if(botUI.interactionBotId&&!botUI.items.some(b=>b.id===botUI.interactionBotId)){botUI.interactionBotId='';botUI.interaction=null}
}
async function loadBots(options={}){
 const projectId=state.projectFilter||'',changed=projectId!==botUI.projectId,silent=!!options.silent&&!changed,revision=++botUI.revision;
 if(changed)botResetProject();
 botUI.projectId=projectId;
 if(!silent){botUI.loading=true;botUI.error='';renderBots()}
 if(!projectId){botUI.loading=false;renderBots();return}
 try{
  const [_,bots,deliveries]=await Promise.all([loadBotModels().catch(()=>{}),api(`/api/notification-bots?projectId=${encodeURIComponent(projectId)}`,{silent}),api(`/api/notification-deliveries?projectId=${encodeURIComponent(projectId)}`,{silent})]);
  if(revision!==botUI.revision||state.projectFilter!==projectId)return;
  botUI.items=bots;botUI.deliveries=deliveries;botReconcileSelection(!silent);
  if(!silent)botMotion('rows');
 }catch(e){if(revision===botUI.revision&&!silent)botUI.error=e.message}
 finally{
  if(revision===botUI.revision){
   botUI.loading=false;
   if(!silent&&botUI.tab==='records'&&botUI.recordsTab==='interactions')loadBotInteractions();
   renderBots();botWatchDeliveries();
  }
 }
}
function renderBots(){
 const host=$('#botsContent');if(!host)return;
 const motion=botUI.motion||{};botUI.motion=null;
 const list=host.querySelector('#botSessionList'),hl=list?.querySelector('.bot-session-hl');
 const before={fold:motion.step?host.querySelector('.bot-step-fold')?.offsetHeight||0:0,hl:hl?.dataset.y!==undefined?Number(hl.dataset.y):undefined,sessionScroll:list?.scrollTop||0,error:botUI.shownError};
 botCancelMotion();
 if(botUI.tab==='edit'&&!botUI.selected)botUI.tab='list';
 renderBotHeading();
 if(!state.projectFilter){host.innerHTML='<div class="empty-properties"><b>Select a project first</b><p>Bots and notification targets are managed per project.</p></div>';botUI.shownError='';return}
 const error=botUI.error?`<div class="bot-message-bar bot-error" role="alert">${escapeHTML(botUI.error)}</div>`:'';
 if(botUI.loading){host.innerHTML=error+botLoadingShell();renderBotIcons(host);bindBots(host);applyBotMotion(host,{},before);return}
 const content=botUI.tab==='edit'?botEditTabHTML(botUI.selected):botUI.tab==='records'?botRecordsHTML():botListHTML(botUI.items);
 host.innerHTML=`${error}<section class="bot-panel" data-bot-panel="${botUI.tab}">${botPanelHeadHTML()}<div class="bot-panel-body">${content}</div></section>`;
 renderBotIcons(host);
 bindBots(host);
 const sessions=host.querySelector('#botSessionList');if(sessions&&before.sessionScroll)sessions.scrollTop=before.sessionScroll;
 applyBotMotion(host,motion,before);
}

// The heading owns the page's solid "Add Bot"; on an empty list the guide's "Add bot" replaces it.
// The editor has its own primary action, and reopening it here would drop unsaved edits.
function renderBotHeading(){
 const add=$('#botNew');if(!add)return;
 add.hidden=!state.projectFilter||botUI.tab==='edit'||(!botUI.items.length&&!botUI.loading);
 add.disabled=botUI.busy||botUI.loading||!canCreateBot();
 add.onclick=()=>botOpenEditor(null);
}
function botSwitchTab(tab){
 if(!BOT_TABS.includes(tab)||tab===botUI.tab||botUI.busy)return;
 const from=BOT_TABS.indexOf(botUI.tab),to=BOT_TABS.indexOf(tab);
 botUI.tab=tab;botUI.error='';botMotion('tab',to>from?1:-1);
 if(tab==='list'){botMotion('rows');if(botUI.flashId){botMotion('flash',botUI.flashId);botUI.flashId=''}}
 if(tab==='records'){botMotion('rows');if(botUI.recordsTab==='interactions'){botMotion('entries');loadBotInteractions()}}
 renderBots();
}
function botOpenEditor(bot){
 if(botUI.busy||(!bot&&!canCreateBot()))return;
 botUI.selected=bot?structuredClone(bot):{name:'',botId:'',channel:'wecom',writeApproval:'readonly',enabled:true,projectId:state.projectFilter};
 Object.assign(botUI,{step:1,sessions:[],query:'',testResult:'',error:''});
 if(botUI.tab==='edit'){botMotion('tab',0);renderBots()}else botSwitchTab('edit');
}
function botGoStep(step,options={}){
 const bot=botUI.selected;if(!bot||botUI.busy||step===botUI.step)return false;
 if(step===2&&!botUsesChatTargetFlow(bot)&&bot.id)loadBotTenant(bot.id);
 if(!botStepAllowed(bot,step)){toast(bot.id?"Choose and save a target chat first":"Save the credentials first",'warn');return false}
 if(botUI.step===1&&bot.id&&botCredentialsDirty(bot)){toast("The credentials have unsaved changes. Save them first.",'warn');return false}
 botMotion('step',{dir:step>botUI.step?1:-1,from:botUI.step});botUI.step=step;botUI.testResult='';
 if(options.render!==false)renderBots();
 return true;
}
function botSwitchRecords(tab){
 if(tab===botUI.recordsTab)return;
 botUI.recordsTab=tab;botMotion('records');botMotion('rows');
 if(tab==='interactions'){botMotion('entries');loadBotInteractions()}
 renderBots();
}
function bindBots(host){
 host.querySelectorAll('[data-bot-tab]').forEach(el=>el.onclick=()=>botSwitchTab(el.dataset.botTab));
 host.querySelectorAll('[data-bot-back]').forEach(el=>el.onclick=()=>botSwitchTab('list'));
 host.querySelector('[data-bot-refresh]')?.addEventListener('click',()=>loadBots());
 host.querySelectorAll('[data-bot-new]').forEach(el=>el.onclick=()=>botOpenEditor(null));
 host.querySelectorAll('[data-bot-edit]').forEach(el=>el.onclick=()=>{const bot=botUI.items.find(b=>b.id===el.dataset.botEdit);if(bot)botOpenEditor(bot)});
 host.querySelectorAll('[data-bot-delete]').forEach(el=>el.onclick=()=>{const bot=botUI.items.find(b=>b.id===el.dataset.botDelete);if(bot)botDelete(bot,el.closest('tr'))});
 host.querySelectorAll('[data-bot-step]').forEach(el=>el.onclick=()=>botGoStep(Number(el.dataset.botStep)));
 host.querySelectorAll('[data-bot-records]').forEach(el=>el.onclick=()=>botSwitchRecords(el.dataset.botRecords));
 bindBotRetry(host);
 bindBotEditor(host);
 host.querySelector('#botInteractionBot')?.addEventListener('change',event=>{botUI.interactionBotId=event.target.value;botUI.interaction=null;botMotion('entries');loadBotInteractions();renderBots()});
 host.querySelector('#botRefreshInteractions')?.addEventListener('click',()=>{loadBotInteractions();renderBots()});
 host.querySelectorAll('[data-interaction-confirm]').forEach(el=>el.onclick=()=>botInteractionAction(el.dataset.interactionConfirm,'confirm',el));
 host.querySelectorAll('[data-interaction-resend]').forEach(el=>el.onclick=()=>botInteractionAction(el.dataset.interactionResend,'resend',el));
 host.querySelectorAll('[data-interaction-push-resend]').forEach(el=>el.onclick=()=>botInteractionAction(el.dataset.interactionPushResend,'push-resend',el));
 host.querySelectorAll('[data-interaction-push-verify]').forEach(el=>el.onclick=()=>botVerifySender(el.dataset.interactionPushVerify,el));
}
function captureBotDraft(host){const form=host.querySelector('#botForm');if(!form||!botUI.selected)return;const bot=botUI.selected,channel=form.elements.channel?.value;if(channel&&channel!==botChannel(bot)){bot.channel=channel;bot.writeApproval='readonly';botUI.motion=null;queueMicrotask(renderBots)}bot.name=form.elements.name.value;bot.botId=form.elements.botId.value;bot.enabled=form.elements.enabled.checked;bot.model=form.elements.model?.value||bot.model||'';bot.interactionEnabled=form.elements.interactionEnabled.checked;bot._secret=form.elements.secret.value;if(form.elements.writeApproval)bot.writeApproval=form.elements.writeApproval.value;if(form.elements.tenantKey)bot._tenantKey=form.elements.tenantKey.value;if(form.elements.cardTemplateId)bot._cardTemplateId=form.elements.cardTemplateId.value}
function botSaveSelected(saved){const index=botUI.items.findIndex(b=>b.id===saved.id);if(index<0)botUI.items.push(saved);else botUI.items[index]=saved;botUI.selected=structuredClone(saved);botUI.error='';nodeBotCache.delete(botUI.projectId)}
function bindBotEditor(host){
 host.querySelector('#botDelete')?.addEventListener('click',()=>botDelete(botStoredBot(botUI.selected)||botUI.selected,null));
 host.querySelector('#botTenantConfirm')?.addEventListener('click',()=>botTenantAction(false));
 host.querySelector('#botTenantRediscover')?.addEventListener('click',()=>botTenantAction(true));
 host.querySelector('#botTenantRefresh')?.addEventListener('click',()=>{if(botUI.selected?.id)loadBotTenant(botUI.selected.id)});
 const form=host.querySelector('#botForm');
 if(form){
  const ready=window.AgentFlowAssistantModels?.bindFeaturePicker(form.querySelector('#botModelPicker'),{
    model:botUI.selected?.model,keepSaved:true,readOnly:form.querySelector('fieldset').disabled
  });
  form.oninput=event=>{event.target.removeAttribute?.('aria-invalid');captureBotDraft(host)};form.onchange=()=>captureBotDraft(host);
  form.onsubmit=async event=>{
   event.preventDefault();
   await ready;
   if(!form.isConnected||botUI.busy)return;
   captureBotDraft(host);
   const bot=botUI.selected,projectId=botUI.projectId,revision=botUI.revision,creating=!bot.id;
   const dingtalk=botChannel(bot)==='dingtalk';
   const missing=['name','botId',...(creating?['secret']:[]),...(creating&&dingtalk?['tenantKey']:[])].map(name=>form.elements[name]).filter(input=>input&&!input.value.trim());
   if(missing.length){
    botShake(missing);
    const c=botChannelInfo(bot);
    const credentials=dingtalk?`${c.app}, ${c.secret}, and the organization’s CorpId`:`${c.app}, and ${c.secret}`;
    const message=creating
     ?`Enter a credential name, ${credentials}.`
     :`Enter a credential name and ${c.app}.`;
    toast(message,'warn');
    return;
   }
   if(bot.interactionEnabled&&!botStoredBot(bot)?.interactionEnabled&&!window.AgentFlowAssistantModels?.concreteModelId(bot.model)){
    form.querySelector('#botModelPicker [data-feature-model]')?.focus();
    toast("Choose a model first",'warn');return;
   }
   const stored=botStoredBot(bot);
   const payload={projectId,name:bot.name,channel:botChannel(bot),botId:bot.botId,enabled:bot.enabled,model:bot.model,interactionEnabled:bot.interactionEnabled,writeApproval:botWriteApproval(bot),secret:form.elements.secret.value};
   if(stored)payload.configVersion=stored.configVersion;
   if(dingtalk){payload.tenantKey=(form.elements.tenantKey?.value||'').trim();payload.cardTemplateId=(form.elements.cardTemplateId?.value||'').trim()}
   if(bot.id&&!payload.secret&&bot.botId===botStoredBot(bot)?.botId&&bot._targetChanged)payload.targetId=bot.target?.id||'';
   if(bot._targetChanged&&(payload.secret||!bot.id)){toast("Save the credentials first, then refresh and choose a target",'warn');return}
   botUI.busy=true;botUI.busyAction='save';renderBots();
   let saved=null;
   try{
    saved=await api(bot.id?`/api/notification-bots/${encodeURIComponent(bot.id)}`:'/api/notification-bots',{method:bot.id?'PUT':'POST',body:JSON.stringify(payload)});
    if(revision!==botUI.revision||projectId!==state.projectFilter){saved=null;return}
    botSaveSelected(saved);if(creating)botUI.flashId=saved.id;toast("Bot settings saved",'ok');
   }catch(e){if(revision===botUI.revision)botUI.error=e.message}
   finally{botUI.busy=false;botUI.busyAction='';if(saved&&botUI.tab==='edit'&&botUI.selected?.id===saved.id&&botGoStep(2,{render:false}))botMotion('check',1);renderBots()}
  };
 }
 host.querySelector('#botSessionSearch')?.addEventListener('input',event=>{botUI.query=event.target.value;host.querySelector('#botSessionList').innerHTML=botSessionHTML();bindBotSessionSelection(host);botPlaceSessionHighlight(host)});
 bindBotSessionSelection(host);
 host.querySelector('#botRefreshSessions')?.addEventListener('click',async()=>{
  if(botUI.busy)return;
  if(botCredentialsDirty(botUI.selected)){toast("Save the new credentials first",'warn');return}
  const id=botUI.selected.id,revision=botUI.revision;botUI.busy=true;botUI.busyAction='sessions';botUI.sessions=[];renderBots();
  try{const result=await api(`/api/notification-bots/${encodeURIComponent(id)}/sessions`);if(revision!==botUI.revision||botUI.selected?.id!==id)return;botUI.sessions=result.sessions;botUI.error='';botUI.selected.health='ready';const stored=botUI.items.find(b=>b.id===id);if(stored)stored.health='ready';botMotion('sessions');toast(`Refreshed ${result.total} available chats`,'ok')}
  catch(e){if(revision===botUI.revision)botUI.error=e.message}
  finally{botUI.busy=false;botUI.busyAction='';renderBots()}
 });
 host.querySelector('#botTelegramApplyId')?.addEventListener('click',()=>{
  const raw=(host.querySelector('#botTelegramDirectId')?.value||'').trim();
  if(!raw){toast('Enter a Telegram Chat ID or Topic ID first','warn');return}
  botUI.selected.target={id:raw,type:raw.startsWith('-')?'group':'single',name:'Telegram '+raw};
  botUI.selected._targetChanged=true;
  renderBots();
 });
 host.querySelector('#botClearTarget')?.addEventListener('click',()=>{botUI.selected.target=null;botUI.selected._targetChanged=!!botStoredBot(botUI.selected)?.target;renderBots()});
 host.querySelector('#botSaveTarget')?.addEventListener('click',async()=>{
  const bot=botUI.selected;if(botUI.busy||!bot?.id)return;
  if(!bot._targetChanged){botGoStep(3);return}
  const stored=botStoredBot(bot),projectId=botUI.projectId,revision=botUI.revision;if(!stored)return;
  if(botCredentialsDirty(bot)){toast("Save the credentials first, then refresh and choose a target",'warn');return}
  botUI.busy=true;botUI.busyAction='target';renderBots();
  let saved=null;const wecom=botUsesChatTargetFlow(stored);
  const put=pendingTargetAction=>api(`/api/notification-bots/${encodeURIComponent(bot.id)}`,{method:'PUT',body:JSON.stringify({projectId,name:stored.name,channel:botChannel(stored),botId:stored.botId,enabled:stored.enabled,model:stored.model,interactionEnabled:stored.interactionEnabled,writeApproval:botWriteApproval(stored),secret:'',targetId:bot.target?.id||'',configVersion:stored.configVersion,pendingTargetAction})});
  try{
   try{saved=await put('')}
   catch(e){
    if(e.code!=='pending_deliveries')throw e;
    // Queued notifications of the previous recipient need an explicit choice.
    const action=await afConfirm({title:"The previous recipient still has notifications waiting to send",message:e.message+". After you switch, those notifications go to the new recipient.",confirmText:"Send them to the new recipient",cancelText:"Don't resend"})?'migrate':await afConfirm({danger:true,title:"Cancel waiting notifications",message:"If you don't resend, notifications waiting for the previous recipient are cancelled and the send log records why.",confirmText:"Cancel them and switch",cancelText:'Back'})?'cancel':'';
    if(!action)return;
    saved=await put(action);
   }
   if(revision!==botUI.revision||projectId!==state.projectFilter){saved=null;return}
   botSaveSelected(saved);toast(saved.target?(wecom?"Target chat saved":`Trial message sent. Saved recipient ${saved.target.name}`):(wecom?"Target chat cleared":"Recipient cleared"),'ok',2600,{data:!!saved.target&&!wecom});
   if(!wecom&&saved.target)botUI.testResult=saved.target.name;
  }catch(e){if(revision===botUI.revision)botUI.error=e.message}
  finally{botUI.busy=false;botUI.busyAction='';if(wecom&&saved?.target&&botUI.tab==='edit'&&botUI.selected?.id===saved.id&&botGoStep(3,{render:false}))botMotion('check',2);renderBots()}
 });
 host.querySelector('#botSendTest')?.addEventListener('click',async()=>{
  const bot=botUI.selected;if(botUI.busy||!bot?.id)return;
  if(bot._targetChanged||botCredentialsDirty(bot)){toast("Save the settings before sending a test",'warn');return}
  const id=bot.id,projectId=botUI.projectId,revision=botUI.revision;botUI.busy=true;botUI.busyAction='test';botUI.testResult='';renderBots();
  try{const result=await api(`/api/notification-bots/${encodeURIComponent(id)}/test`,{method:'POST'});toast(`Test notification sent to ${result.targetName}`,'ok');if(revision===botUI.revision&&botUI.selected?.id===id){botUI.testResult=result.targetName||bot.target?.name||'';botUI.error='';botMotion('result')}try{const records=await api(`/api/notification-deliveries?projectId=${encodeURIComponent(projectId)}`,{silent:true});if(revision===botUI.revision){botUI.deliveries=records;botUI.watchCount=0;botWatchDeliveries()}}catch{}}
  catch(e){if(revision===botUI.revision)botUI.error=e.message}finally{botUI.busy=false;botUI.busyAction='';renderBots()}
 });
}
async function loadBotTenant(id){
 const revision=botUI.revision;
 try{const info=await api(`/api/notification-bots/${encodeURIComponent(id)}/tenant`,{silent:true});if(revision!==botUI.revision||botUI.selected?.id!==id)return;botUI.tenant={...info,botId:id};const bot=botUI.selected;bot.tenantState=info.tenantState;bot.tenantCandidate=info.candidate;const stored=botStoredBot(bot);if(stored){stored.tenantState=info.tenantState;stored.tenantCandidate=info.candidate;stored.configVersion=info.configVersion}}
 catch(e){if(revision===botUI.revision)botUI.tenant={botId:id,queryError:e.message}}
 finally{if(revision===botUI.revision)renderBots()}
}
async function botTenantAction(rediscover){
 const bot=botUI.selected,stored=botStoredBot(bot);if(botUI.busy||!bot?.id||!stored)return;
 const projectId=botUI.projectId,revision=botUI.revision;botUI.busy=true;botUI.busyAction='tenant';renderBots();
 try{
  const saved=await api(`/api/notification-bots/${encodeURIComponent(bot.id)}/tenant/confirm`,{method:'POST',body:JSON.stringify({tenantKey:bot.tenantCandidate?.tenantKey||'',configVersion:stored.configVersion,rediscover})});
  if(revision!==botUI.revision||projectId!==state.projectFilter)return;
  botSaveSelected(saved);toast(rediscover?"Organization discovery started again":"Organization confirmed",'ok');
 }catch(e){if(revision===botUI.revision)botUI.error=e.message}
 finally{botUI.busy=false;botUI.busyAction='';renderBots()}
}
function bindBotSessionSelection(host){host.querySelectorAll('[name="targetId"]').forEach(el=>el.onchange=()=>{botUI.selected.target=structuredClone(botUI.sessions.find(chat=>chat.id===el.value));botUI.selected._targetChanged=botStoredBot(botUI.selected)?.target?.id!==el.value;botMotion('pick');renderBots()})}
async function botDelete(bot,row){
 if(!bot?.id||botUI.busy||botUI.deletingId===bot.id)return;
 if(!await afConfirm(`Delete “${bot.name}”? Existing step bindings will stop sending notifications.`))return;
 if(botUI.deletingId===bot.id)return;
 const projectId=botUI.projectId,revision=botUI.revision;botUI.deletingId=bot.id;
 try{await botDeleteRequest(bot,row,projectId,revision)}
 finally{if(botUI.deletingId===bot.id)botUI.deletingId=''}
}
async function botDeleteRequest(bot,row,projectId,revision){
 try{await api(`/api/notification-bots/${encodeURIComponent(bot.id)}`,{method:'DELETE'})}
 catch(e){if(revision===botUI.revision){botUI.error=e.message;renderBots()}return}
 nodeBotCache.delete(projectId);toast("The bot was deleted",'ok');
 if(revision!==botUI.revision)return;
 botUI.error='';
 if(row?.isConnected){row.inert=true;await botCollapseRow(row)}
 botUI.items=botUI.items.filter(b=>b.id!==bot.id);
 if(botUI.selected?.id===bot.id){botUI.selected=null;botUI.step=1;botUI.testResult='';if(botUI.tab==='edit'){botUI.tab='list';botMotion('tab',-1)}}
 if(botUI.interactionBotId===bot.id){botUI.interactionBotId='';botUI.interaction=null}
 renderBots();loadBots({silent:true});
}
function bindBotRetry(host){host.querySelectorAll('[data-delivery-retry]').forEach(el=>el.onclick=()=>botRetryDelivery(el.dataset.deliveryRetry,el));host.querySelectorAll('[data-delivery-confirm]').forEach(el=>el.onclick=()=>botConfirmDelivery(el.dataset.deliveryConfirm,el))}
async function botConfirmDelivery(id,button){
 button.disabled=true;
 try{
  await api(`/api/notification-deliveries/${encodeURIComponent(id)}/confirm?projectId=${encodeURIComponent(state.projectFilter)}`,{method:'POST'});toast("Recorded as received",'ok');
  const item=botUI.deliveries.find(d=>d.id===id);if(item){item.status='sent';item.receiptSource='manual';item.lastError="An admin confirmed receipt"}
  const host=$('#botsContent');if(host&&item)botPatchDeliveryRow(host,item);
 }catch(e){toast(e.message,'err');button.disabled=false}
}
async function botRetryDelivery(id,button){
 button.disabled=true;
 try{
  await api(`/api/notification-deliveries/${encodeURIComponent(id)}/retry?projectId=${encodeURIComponent(state.projectFilter)}`,{method:'POST'});toast("Added to the retry queue",'ok');
  const item=botUI.deliveries.find(d=>d.id===id);if(item){item.status='pending';item.lastError=''}
  const host=$('#botsContent');if(host&&item)botPatchDeliveryRow(host,item);
  botUI.watchCount=0;botWatchDeliveries();
 }catch(e){toast(e.message,'err');button.disabled=false}
}
// Status changes patch the badge in place so its colour can transition instead of being replaced.
function botPatchDeliveryRow(host,item){
 const row=[...host.querySelectorAll('[data-delivery-row]')].find(el=>el.dataset.deliveryRow===item.id);if(!row)return;
 const badge=row.querySelector('[data-delivery-status] .hui-badge');
 if(badge&&badge.querySelector('.hui-badge-label')?.textContent!==botStatusLabel(item.status)){
  const fresh=document.createElement('template');fresh.innerHTML=botStatusBadge(item.status);const next=fresh.content.firstElementChild;
  badge.className=next.className;badge.dataset.tone=next.dataset.tone;badge.replaceChildren(...next.childNodes);renderBotIcons(badge);
 }
 const extra=row.querySelector('[data-delivery-extra]'),action=row.querySelector('[data-delivery-action]'),actionHTML=botDeliveryActionHTML(item);
 if(extra)extra.innerHTML=botDeliveryExtraHTML(item);
 if(action&&action.dataset.html!==actionHTML){action.dataset.html=actionHTML;action.innerHTML=actionHTML;renderBotIcons(action);bindBotRetry(action)}
}
function botWatchDeliveries(){
 clearTimeout(botUI.watchTimer);botUI.watchTimer=0;
 if(!botUI.deliveries.some(d=>['pending','sending'].includes(d.status))||botUI.watchCount>=24)return;
 botUI.watchTimer=setTimeout(async()=>{
  botUI.watchTimer=0;botUI.watchCount++;
  const projectId=botUI.projectId,revision=botUI.revision;
  if(!projectId||!$('#botsView')?.classList.contains('active'))return;
  try{
   const next=await api(`/api/notification-deliveries?projectId=${encodeURIComponent(projectId)}`,{silent:true});
   if(revision!==botUI.revision||projectId!==botUI.projectId)return;
   const same=next.length===botUI.deliveries.length&&next.every((d,i)=>d.id===botUI.deliveries[i].id),host=$('#botsContent');
   botUI.deliveries=next;
   if(same&&host)next.forEach(item=>botPatchDeliveryRow(host,item));else if(botUI.tab==='records'&&!botUI.busy)renderBots();
  }catch{}
  botWatchDeliveries();
 },2500);
}
async function loadBotInteractions(){
 const bots=botInteractionBots(),bot=bots.find(b=>b.id===botUI.interactionBotId)||bots[0];
 if(!bot){botUI.interaction=null;return}
 const revision=botUI.revision;botUI.interactionBotId=bot.id;botUI.interactionLoading=true;botUI.interactionError='';
 const current=()=>revision===botUI.revision&&botUI.interactionBotId===bot.id;
 try{const result=await api(`/api/notification-bots/${encodeURIComponent(bot.id)}/interactions`,{silent:true});if(!current())return;if(!botUI.interaction)botMotion('entries');botUI.interaction=result}
 catch(e){if(current())botUI.interactionError=e.message}
 finally{if(current()){botUI.interactionLoading=false;renderBots()}}
}
