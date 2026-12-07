"use strict";
/**
 * The slide renderer boundary (007-keep-original-slides, Constitution II).
 *
 *   createSlideRenderer(config) → { available(): boolean, toPdf(buffer, { signal }) → Promise<Buffer>,
 *                                   toPdfs([buffer…], { signal }) → Promise<[Buffer, …(Buffer|null)]> (009, one run),
 *                                   drawPictures([{ name, data }], { signal }) → Promise<Map<name, PNG Buffer>> }
 *
 * `config.renderer` picks the implementation (STORYMOTION_SLIDE_RENDERER):
 *   libreoffice  PowerPoint → PDF with LibreOffice on this server (STORYMOTION_SOFFICE, or found)
 *   none         no slide pictures: PowerPoint imports rebuild every slide, as before
 * Feature code only uses this interface; tests inject a fake one.
 */
const { libreOfficeRenderer, RenderUnavailable, RenderFailed, RenderTimeout, RenderAborted } = require("./libreoffice.cjs");

function noRenderer() {
  return {
    available: () => false,
    toPdf: () => Promise.reject(new RenderUnavailable()),
    toPdfs: () => Promise.reject(new RenderUnavailable()),
    drawPictures: () => Promise.reject(new RenderUnavailable()),
  };
}

/**
 * @param {{ renderer?: "libreoffice" | "none", soffice?: string }} config  config.slideRender
 * @param {object} [opts]  passed to the implementation (tests)
 */
function createSlideRenderer(config = {}, opts = {}) {
  if (config.renderer === "none") return noRenderer();
  return libreOfficeRenderer(config, opts);
}

module.exports = { createSlideRenderer, RenderUnavailable, RenderFailed, RenderTimeout, RenderAborted };
