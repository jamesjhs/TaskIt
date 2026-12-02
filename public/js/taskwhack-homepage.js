// Enhance the static example only. Marketing copy, styles, links and FAQs are
// already present in the HTML and remain usable with JavaScript disabled.
(() => {
  // Existing installations may still launch at the old root URL. Open the app
  // without changing the public page's content or its ordinary browser links.
  if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) {
    window.location.replace('/app' + window.location.search);
    return;
  }

  const tasks = [...document.querySelectorAll('[data-lp-task]')];
  const xp = document.getElementById('lp-demo-xp');
  const progress = document.getElementById('lp-demo-progress');
  const feedback = document.getElementById('lp-demo-feedback');
  const reset = document.getElementById('lp-demo-reset');
  if (!tasks.length || !xp || !progress || !feedback || !reset) return;

  function updateExample() {
    const completed = tasks.filter(task => task.checked).length;
    xp.textContent = `${350 + completed * 50} / 600 XP`;
    progress.value = 50 + completed * 50;
    progress.textContent = `${progress.value} of 300 XP`;
    feedback.textContent = completed === 0
      ? 'Your next bit of progress starts with a tick.'
      : completed === tasks.length
        ? 'Three small wins. +150 XP. Imagine what you could do next.'
        : `${completed} ${completed === 1 ? 'task complete' : 'tasks complete'}. +${completed * 50} XP. Small steps count.`;
  }
  tasks.forEach(task => task.addEventListener('change', updateExample));
  reset.addEventListener('click', () => {
    tasks.forEach(task => { task.checked = false; });
    updateExample();
  });
})();
