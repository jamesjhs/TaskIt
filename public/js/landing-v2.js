/* Presentation-only example: no API calls, storage, or actual rewards. */
(() => {
  const landing = document.getElementById('landingPage');
  if (!landing) return;

  landing.querySelectorAll('[data-lp-auth]').forEach(button => {
    button.addEventListener('click', () => {
      goToAuth(button.dataset.lpAuth);
      window.scrollTo(0, 0);
      const activeTab = document.getElementById(
        button.dataset.lpAuth === 'register' ? 'tabRegisterBtn' : 'tabLoginBtn'
      );
      activeTab?.focus();
    });
  });

  const tasks = [...landing.querySelectorAll('[data-lp-task]')];
  const progress = document.getElementById('lp-demo-progress');
  const feedback = document.getElementById('lp-demo-feedback');
  function updateExample() {
    const completed = tasks.filter(task => task.checked).length;
    const xp = 350 + completed * 50;
    document.getElementById('lp-demo-xp').textContent = `${xp} / 600 XP`;
    progress.value = xp - 300;
    progress.textContent = `${xp - 300} of 300 XP`;
    feedback.textContent = completed
      ? `${completed} of 3 complete. +${completed * 50} example XP. ${completed === 3 ? 'Three small wins. That’s momentum.' : 'A little closer to your next level.'}`
      : 'Your next bit of progress starts with a tick.';
  }
  tasks.forEach(task => task.addEventListener('change', updateExample));
  document.getElementById('lp-demo-reset').addEventListener('click', () => {
    tasks.forEach(task => { task.checked = false; });
    updateExample();
  });
})();
