(() => {
  const requestId = new URLSearchParams(location.search).get('request');
  const token = localStorage.getItem('taskitToken') || sessionStorage.getItem('taskitToken');
  const message = document.getElementById('message');
  const buttons = ['allow', 'deny', 'disconnect'].map(id => document.getElementById(id));
  async function api(path, method, body) {
    const response = await fetch(path, { method, cache: 'no-store', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (response.status === 401 || response.status === 423) {
      location.replace('/auth.html' + (requestId ? '?alexa=' + encodeURIComponent(requestId) : '?alexa=manage'));
      throw new Error('Please sign in to continue.');
    }
    const data = response.status === 204 ? {} : await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to connect Alexa.');
    return data;
  }
  if (!token) {
    location.replace('/auth.html' + (requestId ? '?alexa=' + encodeURIComponent(requestId) : '?alexa=manage'));
    return;
  }
  api('/alexa/account', 'GET').then(user => {
    document.getElementById('account').textContent = 'Signed in as ' + (user.username || user.user?.username || 'your TaskWhack account') + '.';
    buttons[2].disabled = false;
    if (/^[0-9a-f]{64}$/.test(requestId || '')) buttons.slice(0, 2).forEach(button => { button.disabled = false; });
    else message.textContent = 'To connect, enable the TaskWhack skill in the Alexa app and choose Link Account.';
  }).catch(error => { message.textContent = error.message; });
  for (const [id, allow] of [['allow', true], ['deny', false]]) {
    document.getElementById(id).addEventListener('click', async () => {
      buttons.forEach(button => { button.disabled = true; });
      try { const data = await api('/alexa/consent', 'POST', { requestId, allow }); location.replace(data.redirect); }
      catch (error) { message.textContent = error.message; buttons.forEach(button => { button.disabled = false; }); }
    });
  }
  document.getElementById('disconnect').addEventListener('click', async () => {
    buttons[2].disabled = true;
    try { await api('/alexa/connection', 'DELETE'); message.textContent = 'Alexa disconnected. Delete any existing reminders in the Alexa app.'; }
    catch (error) { message.textContent = error.message; buttons[2].disabled = false; }
  });
})();
