const loginForm = document.getElementById('login-form');
const message = document.getElementById('auth-message');

function showMessage(text, success = false) {
  message.textContent = text;
  message.classList.toggle('success', success);
}

async function request(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed. Please try again.');
  return data;
}

document.querySelectorAll('[data-toggle-password]').forEach(button => {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.togglePassword);
    input.type = input.type === 'password' ? 'text' : 'password';
    button.setAttribute('aria-label', input.type === 'password' ? 'Show password' : 'Hide password');
  });
});

document.getElementById('forgot-password').addEventListener('click', () => {
  showMessage('Password recovery is not configured yet. Please contact your LMS administrator.');
});

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = loginForm.querySelector('.submit-button');
  button.disabled = true;
  showMessage('');
  try {
    await request('/api/auth/login', {
      email: document.getElementById('email').value,
      password: document.getElementById('login-password').value,
      rememberMe: document.getElementById('remember-me').checked
    });
    location.assign('/portal');
  } catch (error) {
    showMessage(error.message);
    button.disabled = false;
  }
});
