// The guest provides the magnification screen, but its image processor
// is absent. Track the crop in normalized image coordinates.
export class PlaybackZoom {
  private level = 4;
  x = 0.5;
  y = 0.5;
  get scale() {
    return 2 ** (this.level / 2);
  }

  constructor(focus?: { x: number; y: number }) {
    if (focus) this.center(focus.x, focus.y);
  }

  turn(steps: number) {
    this.level = Math.max(0, Math.min(8, this.level + Math.trunc(steps)));
    this.center(this.x, this.y);
  }

  move(dx: number, dy: number) {
    this.center(this.x + dx / (5 * this.scale), this.y + dy / (5 * this.scale));
  }

  private center(x: number, y: number) {
    const edge = 0.5 / this.scale;
    this.x = Math.max(edge, Math.min(1 - edge, x));
    this.y = Math.max(edge, Math.min(1 - edge, y));
  }

  draw(ctx: CanvasRenderingContext2D, image: HTMLImageElement) {
    const w = image.naturalWidth,
      h = image.naturalHeight;
    const fit = Math.min(640 / w, 392 / h);
    const size = 1 / this.scale;
    const left = this.x - size / 2,
      top = this.y - size / 2;
    ctx.save();
    ctx.drawImage(
      image,
      left * w,
      top * h,
      w * size,
      h * size,
      320 - (w * fit) / 2,
      230 - (h * fit) / 2,
      w * fit,
      h * fit,
    );
    ctx.fillStyle = 'rgba(0,0,0,.72)';
    ctx.fillRect(494, 326, 134, 96);
    ctx.drawImage(image, 498, 330, 126, 88);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffa000';
    ctx.strokeRect(498 + left * 126, 330 + top * 88, size * 126, size * 88);
    ctx.fillStyle = 'white';
    ctx.font = '22px sans-serif';
    ctx.fillText('×' + Number(this.scale.toFixed(1)), 16, 464);
    ctx.restore();
  }
}
