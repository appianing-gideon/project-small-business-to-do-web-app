const form = document.getElementById('auth-form');
const error = document.getElementById('error');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  error.textContent = '';
  button.disabled = true;
  try {
    const res = await fetch(`/api/auth/${form.dataset.action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'todo-app' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    if (res.ok) return location.assign('/');
    error.textContent = (await res.json()).error;
  } catch {
    error.textContent = 'Could not reach the server. Please try again.';
  }
  button.disabled = false;
});
