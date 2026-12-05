// Every pixel held in memory came from a server-redacted frame. The browser
// never receives source artwork, private walls or another player's exploration.
function decode(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  return image.decode().then(() => image);
}

export async function rememberTabletop(scope: string, key: string | null, data: string) {
  const frame = 'data:image/png;base64,' + data;
  if (!key) {
    sessionStorage.removeItem(scope);
    return frame;
  }
  const current = await decode(frame);
  const canvas = document.createElement('canvas');
  canvas.width = current.width;
  canvas.height = current.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return frame;
  const saved = sessionStorage.getItem(scope);
  if (saved?.startsWith(key + '|')) {
    const prior = await decode(saved.slice(key.length + 1)).catch(() => null);
    if (prior) ctx.drawImage(prior, 0, 0);
  }
  ctx.drawImage(current, 0, 0);
  const memory = canvas.toDataURL('image/webp', 0.78);
  try {
    sessionStorage.setItem(scope, key + '|' + memory);
  } catch {
    sessionStorage.removeItem(scope);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.68)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(current, 0, 0);
  return canvas.toDataURL('image/webp', 0.88);
}
