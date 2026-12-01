// MiniTiendAI — Dashboard Tutorial Module
// Depends on globals: allBusinesses, currentStore
// Depends on functions: showBusinessCreationModal, closeAllModals, showSection, showNotification

async function checkFirstTimeUser() {
  if (!allBusinesses || allBusinesses.length === 0) {
    setTimeout(() => {
      showBusinessCreationModal();
    }, 1500);
    return;
  }

  if (currentStore && currentStore.createdAt) {
    const createdAt = currentStore.createdAt.toDate ? currentStore.createdAt.toDate() : new Date(currentStore.createdAt);
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);

    if (createdAt > fiveMinutesAgo) {
      setTimeout(() => {
        showTutorial();
      }, 1000);
      return;
    }
  }

  const tutorialDismissed = localStorage.getItem('minitiendai_tutorial_dismissed');
  if (tutorialDismissed === 'true') {
    return;
  }

  const hasSeenTutorial = localStorage.getItem('minitiendai_tutorial_seen');
  if (!hasSeenTutorial) {
    setTimeout(() => {
      showTutorial();
    }, 1000);
  }
}

function showTutorial() {
  const modal = document.getElementById('tutorial-modal');
  if (modal) {
    showTutorialWelcome();
    window.openModal(modal, {
      initialFocus: '#start-tutorial',
      onEscape: closeTutorialModal
    });
  } else {
    console.error('Tutorial modal not found');
  }
}

function closeTutorialModal() {
  const modal = document.getElementById('tutorial-modal');
  if (modal) window.closeModal(modal);
}

function showTutorialWelcome() {
  const welcome = document.getElementById('tutorial-welcome');
  const steps = document.getElementById('tutorial-steps');
  const navigation = document.getElementById('tutorial-navigation');
  const actions = document.getElementById('tutorial-actions');

  if (welcome) { welcome.style.display = 'block'; welcome.style.visibility = 'visible'; }
  if (steps) { steps.style.display = 'none'; steps.style.visibility = 'hidden'; }
  if (navigation) { navigation.style.display = 'none'; navigation.style.visibility = 'hidden'; }
  if (actions) { actions.style.display = 'flex'; actions.style.visibility = 'visible'; }
}

function startTutorial() {
  const welcome = document.getElementById('tutorial-welcome');
  const steps = document.getElementById('tutorial-steps');
  const navigation = document.getElementById('tutorial-navigation');
  const actions = document.getElementById('tutorial-actions');

  if (welcome) { welcome.style.display = 'none'; welcome.style.visibility = 'hidden'; }
  if (steps) { steps.style.display = 'block'; steps.style.visibility = 'visible'; }
  if (navigation) { navigation.style.display = 'flex'; navigation.style.visibility = 'visible'; }
  if (actions) { actions.style.display = 'none'; actions.style.visibility = 'hidden'; }

  showTutorialStep(1);
}

function showTutorialStep(stepNumber) {
  document.querySelectorAll('.tutorial-step').forEach(step => {
    step.classList.remove('active');
    step.style.display = 'none';
  });

  const currentStep = document.querySelector(`.tutorial-step[data-step="${stepNumber}"]`);
  if (currentStep) {
    currentStep.classList.add('active');
    currentStep.style.display = 'block';
  }

  document.querySelectorAll('.step-dot').forEach((dot, index) => {
    const dotStep = parseInt(dot.getAttribute('data-step') || (index + 1));
    if (dotStep === stepNumber) {
      dot.classList.add('active');
    } else {
      dot.classList.remove('active');
    }
  });

  const progressFill = currentStep?.querySelector('.progress-fill');
  if (progressFill) {
    const progress = (stepNumber / 6) * 100;
    progressFill.style.width = `${progress}%`;
  }

  const prevBtn = document.getElementById('prev-step');
  const nextBtn = document.getElementById('next-step');
  const finishBtn = document.getElementById('finish-tutorial');
  const navigation = document.getElementById('tutorial-navigation');
  const actions = document.getElementById('tutorial-actions');

  if (prevBtn) prevBtn.disabled = stepNumber === 1;
  if (nextBtn) nextBtn.style.display = stepNumber === 6 ? 'none' : 'inline-flex';
  if (finishBtn) finishBtn.style.display = stepNumber === 6 ? 'inline-flex' : 'none';
  if (navigation) navigation.style.display = stepNumber === 6 ? 'none' : 'flex';
  if (actions) actions.style.display = stepNumber === 6 ? 'flex' : 'none';
}

function changeTutorialStep(direction) {
  const currentStep = document.querySelector('.tutorial-step.active');
  const currentStepNumber = parseInt(currentStep.getAttribute('data-step'));

  let newStepNumber;
  if (direction === 'next') {
    newStepNumber = Math.min(currentStepNumber + 1, 6);
  } else {
    newStepNumber = Math.max(currentStepNumber - 1, 1);
  }

  showTutorialStep(newStepNumber);
}

function skipTutorial() {
  localStorage.setItem('minitiendai_tutorial_seen', 'true');
  closeTutorialModal();
}

function dismissTutorialPermanently() {
  localStorage.setItem('minitiendai_tutorial_dismissed', 'true');
  localStorage.setItem('minitiendai_tutorial_seen', 'true');
  closeTutorialModal();
}

function finishTutorial() {
  localStorage.setItem('minitiendai_tutorial_seen', 'true');

  showConfetti();

  setTimeout(() => {
    closeTutorialModal();
    showSection('store');
    showNotification('¡Tutorial completado! Ya puedes comenzar a crear tu tienda.', 'success');
  }, 1500);
}

window.closeTutorialModal = closeTutorialModal;

function resetTutorialProgress() {
  localStorage.removeItem('minitiendai_tutorial_seen');
  localStorage.removeItem('minitiendai_tutorial_dismissed');
  showNotification('Tutorial reiniciado. ¡Puedes verlo de nuevo!', 'success');
  showTutorial();
}

function showConfetti() {
  const confettiContainer = document.createElement('div');
  confettiContainer.className = 'tutorial-confetti';
  document.body.appendChild(confettiContainer);

  const colors = ['#ff3131', '#667eea', '#10b981', '#f59e0b', '#764ba2', '#3b82f6'];
  const pieceCount = 50;

  for (let i = 0; i < pieceCount; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    piece.style.animationDelay = `${Math.random() * 0.5}s`;
    piece.style.transform = `rotate(${Math.random() * 360}deg)`;

    const shapes = ['circle', 'square', 'triangle'];
    const shape = shapes[Math.floor(Math.random() * shapes.length)];
    if (shape === 'circle') {
      piece.style.borderRadius = '50%';
    } else if (shape === 'triangle') {
      piece.style.width = '0';
      piece.style.height = '0';
      piece.style.borderLeft = '5px solid transparent';
      piece.style.borderRight = '5px solid transparent';
      piece.style.borderBottom = `10px solid ${colors[Math.floor(Math.random() * colors.length)]}`;
      piece.style.backgroundColor = 'transparent';
    }

    confettiContainer.appendChild(piece);
  }

  setTimeout(() => {
    confettiContainer.remove();
  }, 3500);
}
