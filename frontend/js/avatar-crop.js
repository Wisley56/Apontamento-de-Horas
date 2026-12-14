/**
 * Recorte de foto de perfil: o usuário arrasta e dá zoom num quadrado; o resultado
 * é uma imagem pequena (data URL JPEG) para o campo `avatar` do Businessmap.
 */

import { $, openDialog, closeDialog } from "./ui.js";

export const AVATAR_SIZE = 160; // exibido a 80x80; o dobro mantém nitidez em telas de alta densidade
const MAX_FILE_BYTES = 10 * 1024 * 1024;

let img = null;
let zoom = 1;
let offset = { x: 0, y: 0 }; // canto superior esquerdo da imagem, em px do canvas
let resolveCrop = null;

const canvas = () => $("#crop-canvas");

function baseScale() {
  const size = canvas().width;
  return size / Math.min(img.naturalWidth, img.naturalHeight);
}

function clampOffset() {
  const size = canvas().width;
  const s = baseScale() * zoom;
  const w = img.naturalWidth * s;
  const h = img.naturalHeight * s;
  offset.x = Math.min(0, Math.max(size - w, offset.x));
  offset.y = Math.min(0, Math.max(size - h, offset.y));
}

function draw() {
  const c = canvas();
  const ctx = c.getContext("2d");
  const size = c.width;
  const s = baseScale() * zoom;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(img, offset.x, offset.y, img.naturalWidth * s, img.naturalHeight * s);
  ctx.save();
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.beginPath();
  ctx.rect(0, 0, size, size);
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2, true);
  ctx.fill("evenodd");
  ctx.restore();
}

function setZoom(next, center) {
  const size = canvas().width;
  const c = center || { x: size / 2, y: size / 2 };
  const ratio = next / zoom;
  offset.x = c.x - (c.x - offset.x) * ratio;
  offset.y = c.y - (c.y - offset.y) * ratio;
  zoom = next;
  clampOffset();
  draw();
}

function exportCrop() {
  const out = document.createElement("canvas");
  out.width = out.height = AVATAR_SIZE;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#fff"; // JPEG não tem transparência
  ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  const k = AVATAR_SIZE / canvas().width;
  const s = baseScale() * zoom * k;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, offset.x * k, offset.y * k, img.naturalWidth * s, img.naturalHeight * s);
  return out.toDataURL("image/jpeg", 0.85);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Não foi possível ler essa imagem."));
    image.src = url;
  });
}

/** Abre o diálogo de recorte; resolve com a data URL ou null se cancelado. */
export async function cropAvatar(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Use uma imagem PNG, JPEG ou WebP.");
  if (file.size > MAX_FILE_BYTES) throw new Error("A imagem passa de 10 MB.");
  img = await loadImage(file);
  zoom = 1;
  $("#crop-zoom").value = "1";
  const size = canvas().width;
  const s = baseScale();
  offset = { x: (size - img.naturalWidth * s) / 2, y: (size - img.naturalHeight * s) / 2 };
  draw();
  openDialog($("#crop-dialog"));
  return new Promise((resolve) => (resolveCrop = resolve));
}

function finish(value) {
  const done = resolveCrop;
  resolveCrop = null;
  if (img) URL.revokeObjectURL(img.src);
  closeDialog($("#crop-dialog"));
  done?.(value);
}

export function bindAvatarCrop() {
  const c = canvas();
  const toCanvas = (e) => {
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * c.width) / r.width, y: ((e.clientY - r.top) * c.height) / r.height };
  };
  let drag = null;

  c.addEventListener("pointerdown", (e) => {
    if (!img) return;
    c.setPointerCapture(e.pointerId);
    const p = toCanvas(e);
    drag = { x: p.x - offset.x, y: p.y - offset.y };
  });
  c.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = toCanvas(e);
    offset = { x: p.x - drag.x, y: p.y - drag.y };
    clampOffset();
    draw();
  });
  const stop = () => (drag = null);
  c.addEventListener("pointerup", stop);
  c.addEventListener("pointercancel", stop);
  c.addEventListener("wheel", (e) => {
    if (!img) return;
    e.preventDefault();
    const next = Math.min(4, Math.max(1, zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    $("#crop-zoom").value = String(next);
    setZoom(next, toCanvas(e));
  }, { passive: false });

  $("#crop-zoom").addEventListener("input", (e) => img && setZoom(Number(e.target.value)));
  $("#crop-apply").addEventListener("click", () => finish(exportCrop()));
  $("#crop-dialog").addEventListener("close", () => resolveCrop && finish(null));
}
