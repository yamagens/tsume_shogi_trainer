window.__tsumeBooted=false;
window.tsumeBootError=function(message){if(window.__tsumeBooted)return;var n=document.getElementById('bootNotice');if(n){n.hidden=false;document.getElementById('bootTitle').textContent='起動できませんでした（v8）';document.getElementById('bootError').textContent=String(message||'原因不明')+'。再読み込みしても解消しない場合は、この表示をお知らせください。';document.getElementById('bootReload').hidden=false;}};
window.addEventListener('error',function(e){window.tsumeBootError(e.message);});window.addEventListener('unhandledrejection',function(e){window.tsumeBootError(e.reason&&e.reason.message||e.reason);});
