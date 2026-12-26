/* nodeCanvas — ce que le moteur attend d'un navigateur pour bâtir un décor sous Node. */
import { createCanvas, loadImage, Path2D } from '@napi-rs/canvas';

globalThis.OffscreenCanvas ??= class { constructor(width, height) { return createCanvas(width, height); } };
globalThis.Path2D ??= Path2D;
globalThis.createImageBitmap ??= async (blob) => loadImage(Buffer.from(await blob.arrayBuffer()));
