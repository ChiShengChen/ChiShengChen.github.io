# Research Playground

An opt-in set of five interactive, procedurally generated scientific visualizations on the
homepage. The academic homepage stays the default: `/` always opens it, no mode is ever restored
from storage, and the page works fully without JavaScript.

| Mode | URL | What it computes |
|---|---|---|
| Neural | `/?mode=neural` | Synthetic 8-channel EEG (256 Hz) and its Hann-windowed FFT amplitude spectrum; stylised brain point cloud |
| Quantum | `/?mode=quantum` | Analytic two-source field ψ = a₁e^{ikr₁} + a₂e^{i(kr₂+φ)}; Re ψ, \|ψ\|², arg ψ; screen profile |
| Dynamics | `/?mode=dynamics` | Two Lorenz trajectories, RK4 with Δt = 0.005; x(t) and log₁₀\|A − B\| |
| Thermal | `/?mode=thermal` | Explicit finite-volume advection–diffusion around one rack; prescribed divergence-free airflow |
| Latent | `/?mode=latent` | Seeded clusters (8-D) or Swiss roll (3-D); raw vs in-browser PCA vs generator coordinates |

Unknown values (`?mode=foo`, `?mode=academic`) fall back to Academic and the parameter is
removed; other query parameters are kept. Switching back to Academic removes only `mode`.

## Run locally

No build step: GitHub Pages serves the files as they are.

```bash
python3 -m http.server 8000          # from the repository root, then open http://127.0.0.1:8000/
```

The test suite (unit tests for the numerics and models, Playwright acceptance tests) and the
measurement scripts are kept outside this public repository, so they are not published with
the site.

## Architecture

```
index.html                 academic page (unchanged content) + switch markup + <main id="academic-view">
playground/
  switch.css               switch styles; inlined into index.html as <style id="pg-switch-css"> (copy it there after editing)
  mode-controller.js       the only playground script on `/`: URL state, history, focus, lazy loading
  registry.js              lazy mode loaders (dynamic import), re-exports the host
  playground.css           scoped styles (.pg-root / .pg-view), loaded on first opt-in
  core/
    host.js                shared experiment shell + lifecycle: mount / pause / resume / resize / destroy
    renderer.js            canvas surface (DPR cap 2, ResizeObserver), ASCII glyph-atlas grid, clean raster
    scheduler.js           requestAnimationFrame loop: user pause, hidden-tab / off-screen suspension, frame stats
    controls.js            accessible native controls (labelled ranges with units, radio groups, selects)
    plot.js                instrument-style panels, ticks and polylines
    math.js                seeded RNG, FFT, Hann, RK4, Lorenz, Jacobi eigen, PCA, 3-D projection
  modes/{neural,quantum,dynamics,thermal,latent}.js
```

Loading: on `/` the controller (≈3 KiB gzip) is injected when the browser is idle, after the
academic page has painted; until then the switch links work as plain `?mode=` links. For an
explicit `?mode=` deep link it loads at once, and a tiny inline script hides the academic view
until the mode mounts (falling back to the academic view after 4 s if scripts fail). Mode code,
renderer and `playground.css` are fetched only on opt-in.

Lifecycle: exactly one host is alive. Switching increments a token so stale dynamic imports are
discarded; `destroy()` aborts every listener (one `AbortController`), disconnects observers,
cancels animation frames and releases canvases. The loop stops when the tab is hidden or the
stage scrolls off-screen and resumes only if the visitor has not paused. With
`prefers-reduced-motion: reduce` each mode opens paused on a meaningful static frame and starts
only on Play. Detail defaults to Low on narrow or ≤ 4-core devices and steps down automatically
if the median frame work exceeds 14 ms, unless the visitor picked a level. Only the render
style and detail level are stored (`localStorage["pg-settings-v1"]`).

Accessibility: the switch is a `<nav>` of links with `aria-current="page"` (no tab pattern);
Academic stays pinned and visible on narrow screens; state changes (mode opened, reset, detail
lowered, errors) go to one polite live region, never per frame. Every canvas has `role="img"`,
an accessible name and a visible text description; all controls are native and keyboard
operable, sliders expose values with units via `aria-valuetext`; drag-to-rotate has a slider
alternative and `touch-action: pan-y` keeps vertical scrolling. If Canvas 2D is unavailable the
stage is replaced by an explanation and the method, links and back links remain.

## Mathematical assumptions per mode

**Neural.** Each channel: 40 fixed-phase sinusoids (0.5–45 Hz, amplitude ∝ 1/f, ≈6 µV RMS) +
one rhythm in the selected band with a slow envelope in [0.3, 1] × amplitude + drift (0.07 and
0.13 Hz) + hash-seeded Gaussian noise (so any sample can be regenerated). Bands used: δ 1–4,
θ 4–8, α 8–13, β 13–30, γ 30–45 Hz (illustrative; γ capped for display). Spectrum: last 512
samples, mean and linear trend removed, periodic Hann window, radix-2 FFT, single-sided and
scaled so a bin-centred sinusoid of amplitude A reads A. Traces show all 1 024 samples when
there is at least half a pixel per sample; on narrower panels each pixel column draws its
minimum and maximum sample (min/max decimation), so no peak is dropped. The brain cloud is a
stylised shape; its brightness interpolates the synthetic band envelope from eight electrode sites with
Gaussian weights. It is **not** source localization.

**Quantum.** Coherent, monochromatic point sources without geometric spreading; a₁ = 1.
Re ψ includes the global factor e^{−iωt}; |ψ|² is time-independent by construction. Intensity
is shown as I/(a₁ + a₂)² (relative, not a probability). ASCII cells box-filter ψ over 2 × 4
sub-samples. Fringe spacing measured on the screen is compared with λL/d (small-angle), and
visibility with 2a₁a₂/(a₁² + a₂²); visibility is reported as n/a when less than one full fringe
is on the screen.

**Dynamics.** σ, ρ, β clamped to [1, 20], [0.5, 50], [0.5, 5]; RK4 at Δt = 0.005; ≤ 2 000
steps per frame; states checked for finite values below 10⁴ (reset with an announcement
otherwise). The reference slope λ₁ ≈ 0.906 (published largest Lyapunov exponent) is drawn only
for the classic parameters; the unit tests reproduce λ₁ ∈ [0.85, 0.96] with this integrator.

**Thermal.** ∂T/∂t + u·∇T = α∇²T + q − κ(T − T_s) on a 1.6 × 1 domain (24–54 cells tall).
Velocity is not solved: face velocities are finite differences of an analytic streamfunction,
pinned to 0 on the boundary, so the discrete flow is exactly divergence-free with zero wall
flux. First-order upwind advection (flux form), FTCS diffusion, adiabatic walls, exact
exponential relaxation in the coil. Δt = 0.9 / (Σoutflow/h + 4α/h²) makes every update a convex
combination (discrete maximum principle). Server heat is normalised by the discretised slot area,
so total heat input is identical at every detail level. A hard 90 °C bound is reported if hit.
Temperatures are on an illustrative, uncalibrated °C scale.

**Latent.** Clusters: five centres (triangular bipyramid) × separation, embedded in 8-D by a
seeded orthonormal basis, plus isotropic noise σ. Swiss roll: t ∈ [1.5π, 4.5π], h ∈ [0, 21],
(t cos t, h, t sin t)/7 + noise, classes = five bands of t. PCA: sample covariance (N − 1),
cyclic Jacobi, consistent eigenvector signs. "Generator (t, h)" is the analytic
parameterisation, not a learned embedding. Linear separability is LDA training accuracy
(pooled-covariance Mahalanobis nearest mean), which is invariant to affine rescaling of the axes.

## Limitations

- Every visualization is illustrative: synthetic data, simplified models, no patient data, no
  facility data, no trained models, no claims about quantum advantage or forecasting skill.
- Thermal is not CFD (no momentum, buoyancy or turbulence; the flow pattern is assumed) and has
  no research links because there is no published work on it yet.
- Rendering is Canvas 2D only (no WebGL). Measured on Chromium; Firefox and Safari are untested.

## Adding a mode

1. Create `playground/modes/<id>.js` exporting a default definition: `id`, `title`, `subtitle`,
   `accent`, `concept` (one line), `label` (limitations tag), `canvasLabel`, `summary` (fallback
   text), `method[]`, `limits[]`, `links[]` (only URLs already on the site) and
   `create(api)` returning `{ resize(w, h), step(dt), draw(), reset(), readouts(), describe(),
   settingsChanged?(what), destroy?() }`. Keep model code DOM-free and export it for unit tests.
2. Add a loader to `LOADERS` in `registry.js`.
3. Add `<li><a href="?mode=<id>" data-mode="<id>">Title</a></li>` to the switch in `index.html`
   and the id to the boot regex in the `<head>` script (keep the two lists identical).
4. Add unit tests for the model and add the mode to the acceptance tests.
   If a mode is not ready, leave it out of the switch rather than shipping a placeholder.
