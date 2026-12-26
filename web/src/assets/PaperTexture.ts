class PaperTexture {
  private readonly image = new Image();
  private ready = false;

  public constructor() {
    this.image.addEventListener("load", () => {
      this.ready = true;
      window.dispatchEvent(new Event("paper-asset-ready"));
    });
    this.image.src = "/assets/01-paper-warm.png";
  }

  public draw(context: CanvasRenderingContext2D, width: number, height: number): void {
    if (!this.ready) return;
    const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
    const imageWidth = this.image.naturalWidth * scale;
    const imageHeight = this.image.naturalHeight * scale;
    context.drawImage(this.image, (width - imageWidth) / 2, (height - imageHeight) / 2, imageWidth, imageHeight);
  }
}

export const WARM_PAPER_IMAGE = new PaperTexture();
