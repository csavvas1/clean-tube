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
