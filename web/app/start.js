const renderSOPCatalogBase=renderSOPCatalog;
renderSOPCatalog=function(){renderSOPCatalogBase();const success=document.querySelector('.overview-metric.success span');if(success)success.textContent="Successful runs";const successSmall=document.querySelector('.overview-metric.success small');if(successSmall)successSmall.textContent="Total successes"};
boot().catch(e=>{finishBootLoader();document.body.innerHTML=`<pre style="padding:30px">Startup failed: ${escapeHTML(e.message)}</pre>`});
