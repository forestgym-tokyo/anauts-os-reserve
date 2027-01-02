(() => {
  'use strict';
  const endpoint = 'https://script.google.com/macros/s/AKfycbyvpQRxRpMRfpaQHtBar77dViCqPl-hdFW-2yMdozhN8RHtwcrFiNEM9cvEbny4x9q0/exec';
  let id, opened, started;
  function send(stage) {
    try {
      fetch(endpoint, {
        method:'POST', mode:'no-cors', keepalive:true, credentials:'omit', referrerPolicy:'no-referrer',
        body:JSON.stringify({action:'tourNotice', viewId:id, stage, opened, elapsed:Date.now()-opened})
      }).catch(()=>{});
    } catch (_) {}
  }
  function display() {
    if (id || document.visibilityState !== 'visible' || document.prerendering) return;
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,'0')).join('');
    opened = Date.now();
    started = false;
    send('view');
  }
  function edit(e) {
    if (started || !e.isTrusted || !e.target.matches?.('#applicationForm :is(#name1,#phone1,#email1,#name2,#phone2,#email2,#partySize)')) return;
    if (!e.target.value.trim()) return;
    display();
    if (!id) return;
    started = true;
    send('start');
  }
  document.addEventListener('input',edit,true);
  document.addEventListener('change',edit,true);
  document.addEventListener('visibilitychange',display);
  document.addEventListener('prerenderingchange',display);
  window.addEventListener('pageshow',e=>{ if (e.persisted) id=null; display(); });
  display();
})();
