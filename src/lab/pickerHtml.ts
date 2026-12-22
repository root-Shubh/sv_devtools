// Markup of the Color tool picker. It stays in the page, hidden, and is shown for that tool only.

const tab = (id: string, label: string, pressed: boolean): string =>
  `<button id="${id}" type="button" aria-pressed="${pressed}">${label}</button>`;

const slider = (id: string, label: string, max: number): string =>
  `<label class="pk-row" id="${id}-row"><span>${label}</span><input id="${id}" class="pk-range" type="range" min="0" max="${max}"></label>`;

export const PICKER_HTML = `<section id="picker-pane" class="pane pk" aria-label="Colour picker" hidden>
        <div class="pane-head"><span>Pick a colour</span>
          <span class="tools"><span class="seg" role="group" aria-label="Pick for">${tab("pk-for-colour", "Colour", true)}${tab("pk-for-back", "Background", false)}</span></span>
        </div>
        <div class="pk-body">
          <div class="seg pk-tabs" role="group" aria-label="Picker">${tab("pk-tab-wheel", "Wheel", true)}${tab("pk-tab-gradient", "Gradient", false)}${tab("pk-tab-image", "Image", false)}</div>
          <div id="pk-mode-wheel" class="pk-area pk-wheel">
            <canvas id="pk-wheel" width="440" height="440" tabindex="0" role="slider" aria-label="Colour wheel: left and right change hue, up and down change saturation"></canvas>
            <span id="pk-wheel-mark" class="pk-mark" aria-hidden="true"></span>
          </div>
          <div id="pk-mode-gradient" class="pk-area" hidden>
            <div id="pk-square" class="pk-square" tabindex="0" role="slider" aria-label="Gradient: left and right change saturation, up and down change brightness"></div>
            <span id="pk-square-mark" class="pk-mark" aria-hidden="true"></span>
          </div>
          <div id="pk-mode-image" class="pk-image" hidden>
            <button id="pk-open" class="btn" type="button">Choose an image</button>
            <input id="pk-file" type="file" accept="image/*" hidden>
            <p class="sub">Or paste a screenshot with Ctrl+V, or hold Shift and drop a file here. The image stays on this computer.</p>
            <div id="pk-image-area" hidden>
              <canvas id="pk-image" tabindex="0" role="img" aria-label="Your image: arrow keys move the dropper, Enter picks the colour"></canvas>
              <div class="pk-under"><canvas id="pk-loupe" width="110" height="110" aria-hidden="true"></canvas><span id="pk-under" class="mono"></span></div>
            </div>
          </div>
          ${slider("pk-hue", "Hue", 360)}
          ${slider("pk-value", "Brightness", 100)}
          ${slider("pk-alpha", "Opacity", 100)}
          <div class="pk-current">
            <span id="pk-chip" class="swatch pk-chip" aria-hidden="true"></span>
            <input id="pk-hex" class="pk-hex mono" type="text" spellcheck="false" autocomplete="off" aria-label="Colour value. You can paste HEX, rgb(), hsl() or a name">
            <button id="pk-nobg" class="btn" type="button" hidden>Remove background</button>
          </div>
          <div class="pk-theme">
            <span class="seg" role="group" aria-label="Theme kind">${tab("pk-theme-dark", "Dark", true)}${tab("pk-theme-light", "Light", false)}</span>
            <button id="pk-theme-try" class="btn" type="button" title="Changes your VS Code user settings until you reset">Try as theme</button>
            <button id="pk-theme-reset" class="btn" type="button">Reset theme</button>
          </div>
        </div>
      </section>`;
