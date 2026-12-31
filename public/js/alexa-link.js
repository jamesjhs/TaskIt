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
  async function reminders() {
    try {
      const data = await api('/alexa/reminders','GET');
      const panel = document.getElementById('reminder-status'); panel.replaceChildren();
      const setup = document.createElement('p'); setup.textContent = data.setupReady && data.authorized ? 'Background authorization available. Enable synchronization for a selected reminder in Alexa.' : 'Background setup incomplete. Allow reminders and relink in the Alexa app. An administrator may need to complete the Amazon setup.'; panel.append(setup);
      for (const row of data.reminders) {
        const item = document.createElement('p'); item.textContent = row.title + ': ' + row.status.replace(/_/g,' ') + '. ' + row.reason + ' Saved time: ' + row.localTime + ' ' + row.timeZone; panel.append(item);
        if (row.taskId && row.enabled) {
          const cancel = document.createElement('button'); cancel.type='button'; cancel.textContent='Cancel reminder for ' + row.title;
          cancel.addEventListener('click',async () => { cancel.disabled=true; try { await api('/alexa/reminders/'+encodeURIComponent(row.id)+'/cancel','POST'); await reminders(); } catch (error) { message.textContent=error.message; cancel.disabled=false; } }); panel.append(cancel);
        }
      }
    } catch (error) { message.textContent=error.message; }
  }
  document.getElementById('refresh-reminders').addEventListener('click',reminders);
  document.getElementById('disable-reminders').addEventListener('click',async () => { const button=document.getElementById('disable-reminders'); button.disabled=true; try { await api('/alexa/reminders','DELETE'); await reminders(); } catch (error) { message.textContent=error.message; } finally { button.disabled=false; } });
  if (!token) {
    location.replace('/auth.html' + (requestId ? '?alexa=' + encodeURIComponent(requestId) : '?alexa=manage'));
    return;
  }
  api('/alexa/account', 'GET').then(user => {
    document.getElementById('account').textContent = 'Signed in as ' + (user.username || user.user?.username || 'your TaskWhack account') + '.';
    buttons[2].disabled = false;
    void reminders();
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
