import { el } from './util.js';

export function enablePip(video, auto) {
  if (!video) return;
  video.removeAttribute('disablepictureinpicture');
  video.disablePictureInPicture = false;
  if (auto) {
    video.setAttribute('autopictureinpicture', '');
    video.autoPictureInPicture = true;
  }
  video.setAttribute('playsinline', '');
}

export function togglePip(video) {
  if (!video) return;
  if (typeof video.webkitSetPresentationMode === 'function') {
    const mode = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
    video.webkitSetPresentationMode(mode);
  } else if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {});
  } else if (video.requestPictureInPicture) {
    video.requestPictureInPicture().catch(() => {});
  }
}

export function installButtons({ getVideo, onDock, showDock }) {
  const host = document.getElementById('player-container-id');
  if (!host || host.querySelector('#ct-buttons')) return;
  const wrap = el('div', { id: 'ct-buttons' });
  const pipBtn = el('button', { id: 'ct-pip', type: 'button', 'aria-label': 'Picture in picture' }, 'PiP');
  pipBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePip(getVideo()); });
  wrap.appendChild(pipBtn);
  if (showDock) {
    const dockBtn = el('button', { id: 'ct-dock-btn', type: 'button', 'aria-label': 'Mini player' }, '⌄');
    dockBtn.addEventListener('click', (e) => { e.stopPropagation(); onDock(); });
    wrap.appendChild(dockBtn);
  }
  host.appendChild(wrap);
}
