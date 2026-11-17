const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const message = document.getElementById('auth-message');
const switchButton = document.getElementById('switch-mode');
let registrationMode = false;
let registrationComplete = false;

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

switchButton.addEventListener('click', () => {
  if (registrationComplete) return location.assign('/portal');
  registrationMode = !registrationMode;
  loginForm.classList.toggle('hidden', registrationMode);
  registerForm.classList.toggle('hidden', !registrationMode);
  document.getElementById('form-title').textContent = registrationMode ? 'Student Registration' : 'Student Login';
  document.getElementById('form-subtitle').textContent = registrationMode ? 'Create your MR.H Studio student account' : 'Login to your student dashboard';
  document.getElementById('switch-copy').textContent = registrationMode ? 'Already registered?' : 'New to MR.H Studio?';
  switchButton.textContent = registrationMode ? 'Login to your account' : 'Create an account';
  showMessage('');
});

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
      studentId: document.getElementById('student-id').value,
      password: document.getElementById('login-password').value,
      rememberMe: document.getElementById('remember-me').checked
    });
    location.assign('/portal');
  } catch (error) {
    showMessage(error.message);
    button.disabled = false;
  }
});

registerForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = registerForm.querySelector('.submit-button');
  button.disabled = true;
  showMessage('');
  try {
    const result = await request('/api/auth/register', {
      fullName: document.getElementById('full-name').value,
      email: document.getElementById('email').value,
      password: document.getElementById('register-password').value,
      courseId: document.getElementById('course').value
    });
    showMessage(`Registration complete. Your Student ID is ${result.student.studentId}. Save it for login.`, true);
    switchButton.textContent = 'Continue to dashboard';
    registrationComplete = true;
    loginForm.classList.add('hidden');
    registerForm.classList.add('hidden');
    document.getElementById('form-title').textContent = 'Registration Complete';
    document.getElementById('form-subtitle').textContent = 'Your account is ready';
  } catch (error) {
    showMessage(error.message);
    button.disabled = false;
  }
});

fetch('/api/courses', { credentials: 'same-origin' })
  .then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Courses could not be loaded.');
    const select = document.getElementById('course');
    select.replaceChildren(new Option('Select your course', ''));
    for (const course of data.courses) select.add(new Option(course.courseName, course.id));
    if (!data.courses.length) {
      showMessage('No courses are available yet. The course catalog needs to be imported by an administrator.');
    }
  })
  .catch(error => {
    document.getElementById('course').replaceChildren(new Option('Courses unavailable', ''));
    showMessage(error.message);
  });
