// Shared accessible feedback: one polite status region and one alert region per page,
// inline message rendering with an optional recovery action, and a confirm dialog.
(() => {
  const createRegion = (role) => {
    const region = document.createElement('div');
    region.className = 'feedback-live';
    region.setAttribute('role', role);
    region.setAttribute('aria-live', role === 'alert' ? 'assertive' : 'polite');
    region.setAttribute('aria-atomic', 'true');
    document.body.append(region);
    return region;
  };

  let statusRegion;
  let alertRegion;
  const regions = () => {
    statusRegion ||= createRegion('status');
    alertRegion ||= createRegion('alert');
    return { statusRegion, alertRegion };
  };

  // Clearing first lets screen readers repeat an identical message.
  const speak = (message, type) => {
    const { statusRegion: status, alertRegion: alert } = regions();
    const region = type === 'error' ? alert : status;
    region.textContent = '';
    window.setTimeout(() => { region.textContent = message; }, 50);
  };

  const show = (target, message, { type = 'info', action, announce = true } = {}) => {
    if (target) {
      target.replaceChildren(document.createTextNode(message));
      if (message) {
        target.dataset.feedbackType = type;
      } else {
        delete target.dataset.feedbackType;
      }
      if (message && action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'feedback-action';
        button.textContent = action.label;
        button.addEventListener('click', () => {
          show(target, '');
          action.onClick();
        }, { once: true });
        target.append(' ', button);
      }
    }
    if (message && announce) {
      speak(action ? `${message} ${action.label} is available.` : message, type);
    }
  };

  const clear = (target) => show(target, '');

  let dialog;
  const buildDialog = () => {
    dialog = document.createElement('dialog');
    dialog.className = 'modal-dialog';
    dialog.setAttribute('aria-labelledby', 'modal-dialog-title');
    dialog.setAttribute('aria-describedby', 'modal-dialog-message');
    dialog.innerHTML = `
      <form method="dialog" class="modal-dialog-form">
        <h2 class="modal-dialog-title" id="modal-dialog-title"></h2>
        <p class="modal-dialog-message" id="modal-dialog-message"></p>
        <div class="modal-dialog-actions">
          <button type="submit" value="cancel" class="modal-dialog-cancel" autofocus></button>
          <button type="submit" value="confirm" class="modal-dialog-confirm"></button>
        </div>
      </form>`;
    document.body.append(dialog);
    return dialog;
  };

  const confirm = ({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', destructive = false, returnFocus }) => {
    if (typeof HTMLDialogElement !== 'function') {
      return Promise.resolve(window.confirm(`${title}\n\n${message}`));
    }
    const modal = dialog || buildDialog();
    // Safari does not focus buttons on click, so callers pass the trigger explicitly.
    const trigger = returnFocus || document.activeElement;
    modal.querySelector('.modal-dialog-title').textContent = title;
    modal.querySelector('.modal-dialog-message').textContent = message;
    modal.querySelector('.modal-dialog-cancel').textContent = cancelLabel;
    const confirmButton = modal.querySelector('.modal-dialog-confirm');
    confirmButton.textContent = confirmLabel;
    confirmButton.classList.toggle('is-destructive', destructive);
    modal.returnValue = '';

    return new Promise((resolve) => {
      modal.addEventListener('close', () => {
        if (trigger instanceof HTMLElement && trigger.isConnected) {
          trigger.focus();
        }
        resolve(modal.returnValue === 'confirm');
      }, { once: true });
      modal.showModal();
      modal.querySelector('.modal-dialog-cancel').focus();
    });
  };

  window.VoidFeedback = { show, clear, announce: speak, confirm };
})();
