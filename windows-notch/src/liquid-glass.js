(() => {
  'use strict';

  const VERT_SRC = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  // Shader Liquid Glass para o notch: SDF unificada (corpo + orelhas côncavas nas 4 bordas),
  // normal 3D de menisco, refração de Fresnel, dispersão cromática RGB sutil nas bordas curvas
  // e reflexo especular dinâmico ligado ao ponteiro e às transições.
  const GLASS_FRAG_SRC = `
    precision highp float;
    varying vec2 v_uv;

    uniform vec2 u_res;      // tamanho do canvas em CSS px
    uniform vec2 u_box;      // tamanho atual do .notch (w, h) em CSS px
    uniform float u_radius;  // raio dos cantos livres (14..22)
    uniform float u_edge;    // 0=top, 1=bottom, 2=left, 3=right
    uniform float u_ear;     // raio das orelhas côncavas (10px)
    uniform float u_open;    // 0..1
    uniform float u_dark;    // 1=dark, 0=light
    uniform vec2 u_pointer;  // posição do ponteiro normalizada 0..1 (origem topo-esquerda)
    uniform float u_hover;   // 0..1 presença do ponteiro
    uniform float u_pulse;   // 0..1 energia da transição abertura/fechamento

    // Converte coordenada de tela (origem topo-esquerda) para espaço canônico "top":
    // x em [-halfW, +halfW], y >= 0 crescendo para dentro da tela.
    vec2 toCanonical(vec2 px, out float halfW, out float depth) {
      if (u_edge < 0.5) {
        // top
        halfW = u_box.x * 0.5;
        depth = u_box.y;
        return vec2(px.x - u_res.x * 0.5, px.y);
      } else if (u_edge < 1.5) {
        // bottom
        halfW = u_box.x * 0.5;
        depth = u_box.y;
        return vec2(px.x - u_res.x * 0.5, u_res.y - px.y);
      } else if (u_edge < 2.5) {
        // left
        halfW = u_box.y * 0.5;
        depth = u_box.x;
        return vec2(px.y - u_res.y * 0.5, px.x);
      } else {
        // right
        halfW = u_box.y * 0.5;
        depth = u_box.x;
        return vec2(px.y - u_res.y * 0.5, u_res.x - px.x);
      }
    }

    // SDF exata da ilha + orelhas côncavas no espaço canônico "top".
    float sdNotch(vec2 p, float halfW, float depth, float r, float rEar) {
      float cr = min(r, min(halfW, depth));
      // Caixa com cantos arredondados só em y = depth (topo estendido acima de y=0)
      vec2 b = vec2(halfW, (depth + cr) * 0.5);
      vec2 c = vec2(0.0, (depth - cr) * 0.5);
      vec2 d = abs(p - c) - (b - vec2(cr));
      float body = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - cr;

      // Orelhas côncavas nas duas laterais junto a y = 0
      float ax = abs(p.x);
      float earBox = max(ax - (halfW + rEar), p.y - rEar);
      float earCut = rEar - length(vec2(ax - (halfW + rEar), p.y - rEar));
      float ear = max(earBox, earCut);

      float shape = min(body, ear);
      return shape;
    }

    // Both inputs have their origin at the top left. The Windows bitmap is BGRX.
    uniform sampler2D u_scene;
    uniform float u_live;
    uniform float u_layer; // 0: notch, 1: wallpaper, 2: settings lens
    uniform vec4 u_rect;

    vec3 sampleScene(vec2 px) {
      vec3 c = texture2D(u_scene, px / u_res).rgb;
      return u_layer < 0.5 ? c.bgr : c;
    }

    float shape(vec2 px) {
      if (u_layer > 1.5) {
        vec2 q = abs(px - u_rect.xy) - u_rect.zw + u_radius;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_radius;
      }
      float halfW, depth;
      vec2 p = toCanonical(px, halfW, depth);
      return sdNotch(p, halfW, depth, u_radius, u_ear);
    }

    void main() {
      vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
      if (u_layer == 1.0) {
        gl_FragColor = vec4(sampleScene(px), 1.0);
        return;
      }

      float d = shape(px);
      if (d > 0.7) discard;
      float coverage = 1.0 - smoothstep(-0.7, 0.7, d);
      vec2 dx = vec2(0.7, 0.0);
      vec2 dy = dx.yx;
      vec2 outward = normalize(vec2(shape(px+dx) - shape(px-dx),
                                     shape(px+dy) - shape(px-dy)) + 0.00001);
      // A convex rim joins a nearly flat centre. Compute the normal in screen
      // space so the illumination stays fixed on every monitor edge.
      float bevel = u_layer > 1.5 ? min(u_radius, 16.0) : mix(8.0, 21.0, u_open);
      float t = clamp(1.0 + d / bevel, 0.0, 1.0);
      float slope = t * t * 0.975;
      vec3 normal = vec3(outward * slope, sqrt(1.0 - slope*slope));
      vec3 ray = refract(vec3(0.0, 0.0, -1.0), normal, 1.0 / 1.48);
      float thickness = bevel * (1.42 + u_pulse * 0.24);
      vec2 offset = ray.xy * thickness / max(-ray.z, 0.2);
      vec2 at = px + offset;
      vec2 pointer = u_pointer * u_res;
      float proximity = 1.0 - smoothstep(0.0, 175.0, distance(pointer, px));
      float glint = proximity * u_hover;
      float edge = smoothstep(0.1, 0.95, t);
      vec3 tint = mix(vec3(0.985,0.991,1.0), vec3(0.043,0.055,0.084), u_dark);
      vec3 col = tint;
      float alpha = mix(0.61, 0.74, u_open) - 0.26*edge;
      if (u_live > 0.5) {
        // Diffuse the centre for readability, retaining sharp, slightly split
        // reflections along the meniscus. All distances are in CSS pixels.
        float diffusion = u_layer > 1.5 ? 6.0 : mix(4.0, 14.0, u_open);
        vec2 split = offset * 0.028;
        vec3 center = vec3(sampleScene(at+split).r, sampleScene(at).g, sampleScene(at-split).b);
        vec3 soft = vec3(0.0);
        // A spiral avoids repeated ghost images on high-contrast backgrounds.
        vec2 radial = vec2(mix(diffusion, 0.6, edge), 0.0);
        for (int i = 0; i < 12; i++) {
          soft += sampleScene(at + radial * sqrt((float(i)+0.5)/12.0));
          radial = mat2(-0.73737, 0.67549, -0.67549, -0.73737) * radial;
        }
        col = mix(soft / 12.0, center, 0.065 + 0.82*edge);
        float luma = dot(col, vec3(0.2126,0.7152,0.0722));
        col = mix(vec3(luma), col, 1.22);
        float contrast = mix(1.0 - luma, luma, u_dark);
        float wash = mix(0.18, 0.69, smoothstep(0.08, 0.96, contrast));
        if (u_layer < 0.5) wash = max(wash, 0.42 + u_open * 0.05);
        col = mix(col, tint, mix(wash, 0.055, edge));
        alpha = 1.0;
      }

      // Twin grazing reflections, an inner shadow and a moving point light.
      vec2 key = normalize(vec2(-0.59,-0.81) + (u_pointer - 0.5) * 0.75 * u_hover);
      float incidence = dot(outward, key);
      float streak = pow(abs(incidence), 4.0);
      float line = 1.0 - smoothstep(0.0, 1.35, abs(d+0.72));
      float arc = exp(-pow(abs(d + 2.8) / 1.9, 2.0));
      float fresnel = pow(1.0 - normal.z, 3.0);
      float spec = line * (0.29 + 0.61*streak) + arc * (0.05 + 0.21*streak)
                 + glint * (0.06 + 0.47*edge) + fresnel * 0.25;
      col *= 1.0 - 0.22*edge*(1.0-streak) - 0.25*smoothstep(-0.85,0.0,d);
      col = mix(col, vec3(1.0), clamp(spec,0.0,1.0));
      col += vec3(0.04,0.07,0.10) * (glint + 0.45*u_pulse);
      gl_FragColor = vec4(clamp(col,0.0,1.0), coverage * max(alpha, spec));
    }
  `;

  const EDGE_INDEX = { top: 0, bottom: 1, left: 2, right: 3 };

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn(gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function createProgram(gl, vertSrc, fragSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }

  function setupQuad(gl, prog) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    return buf;
  }

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const light = matchMedia('(prefers-color-scheme: light)');
  const prefersReducedMotion = () => motion.matches;
  const isDarkScheme = () => !light.matches;

  // Sem WebGL, a luz acompanha o ponteiro em um gradiente CSS.
  let pending = null;
  window.addEventListener('pointermove', event => {
    if (!document.body.classList.contains('css-glass') || motion.matches || pending) return;
    const host = document.getElementById('notch') || document.body;
    if (host !== document.body && !host.contains(event.target)) return;
    pending = requestAnimationFrame(() => {
      pending = null;
      const rect = host.getBoundingClientRect();
      host.style.setProperty('--light-x', (event.clientX - rect.left) + 'px');
      host.style.setProperty('--light-y', event.clientY - (host === document.body ? 0 : rect.top) + 'px');
    });
  }, { passive: true });

  function bindScene(gl) {
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    clearScene(gl);
  }

  function clearScene(gl) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  // No screen access in Settings. Draw a static backdrop once per theme/size.
  function wallpaper(w, h, dark) {
    const sheet = document.createElement('canvas');
    sheet.width = w;
    sheet.height = h;
    const ctx = sheet.getContext('2d');
    ctx.scale(w, h);
    function fill(colors, start, end) {
      const gradient = ctx.createLinearGradient(0, start, 0.85, end);
      colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
      ctx.fillStyle = gradient;
      ctx.fill();
    }
    ctx.rect(0, 0, 1, 1);
    fill(dark ? ['#101627','#243856','#413654'] : ['#e7effb','#b6daf7','#d3c9ee'], 0, 1);
    const waves = [
      [0.76, 0.28, 0.42, 0.05, ['#144568','#147799','#265db3','#30345f'], ['#8dd7f8','#a8e9ff','#79baff','#b0abed']],
      [0.41, 0.92, 0.14, 0.24, ['#122144','#172a6c','#504b9d','#67508f'], ['#b4d5fa','#8ab0f7','#afaff7','#edcff3']],
      [0.91, 0.38, 1.14, 0.54, ['#0c162b','#23375c','#543461','#703d54'], ['#e8effc','#bcd2fd','#edcef0','#ffd7c2']],
      [0.79, 1.08, 0.63, 0.92, ['#0c1426','#15233f','#191831'], ['#c4dcfa','#e3e9fc', '#f3ebfe']],
    ];
    for (const [a,b,c,d,night,day] of waves) {
      ctx.beginPath();
      ctx.moveTo(0,a);
      ctx.bezierCurveTo(0.28,b,0.67,c,1,d);
      ctx.lineTo(1,1);
      ctx.lineTo(0,1);
      ctx.closePath();
      fill(dark ? night : day, a, d);
      ctx.strokeStyle = dark ? '#b3faff45' : '#ffffffa0';
      ctx.lineWidth = 0.002;
      ctx.stroke();
    }
    return sheet;
  }

  function initGL(canvas, fragSrc, premultipliedAlpha) {
    const opts = { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha, preserveDrawingBuffer: false, powerPreference: 'low-power' };
    const gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    if (!gl) return null;
    const prog = createProgram(gl, VERT_SRC, fragSrc);
    if (!prog) return null;
    gl.useProgram(prog);
    setupQuad(gl, prog);
    bindScene(gl);
    return { gl, prog };
  }

  function createNotchRenderer({ canvas, notchEl, onFallback }) {
    let active = false;
    let failed = false;
    let gl = null;
    let prog = null;
    let uniforms = null;
    let rafId = null;
    let transitionUntil = 0;
    let edge = 'top';
    let targetOpen = 0;
    let currOpen = 0;
    let targetPointer = { x: 0.35, y: 0.28 };
    let currPointer = { x: 0.35, y: 0.28 };
    let targetHover = 0;
    let currHover = 0;
    let lastW = 0;
    let lastH = 0;

    let requested = false;
    let live = false;
    let pollTimer, reading = false, lastRead = 0;
    let generation = 0;

    function setDesktop(on) {
      if (requested === on) return;
      requested = on;
      generation++;
      clearTimeout(pollTimer);
      if (on) {
        poll(generation);
      } else {
        window.notch.backdrop(null).catch(() => {});
        if (gl && live) clearScene(gl);
        live = false;
        delete canvas.dataset.live;
        scheduleRender();
      }
    }

    async function poll(epoch) {
      if (!requested || epoch !== generation) return;
      reading = true;
      lastRead = performance.now();
      const { width, height } = canvas.getBoundingClientRect();
      let frame;
      try {
        if (width > 0 && height > 0) frame = await window.notch.backdrop({ width, height });
      } catch { /* Window closed or sampler unavailable. */ }
      if (epoch !== generation) return;
      reading = false;
      if (frame?.pixels) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, frame.width, frame.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, frame.pixels);
        live = true;
        canvas.dataset.live = 'true';
        scheduleRender();
      } else if (!frame && live) {
        clearScene(gl);
        live = false;
        delete canvas.dataset.live;
        scheduleRender();
      }
      // Never queue a second read. Static scenes need neither IPC pixels nor GPU draws.
      let delay = frame?.same ? (targetOpen ? 220 : 420) : (targetOpen ? 85 : 110);
      if (performance.now() < transitionUntil) delay = 48;
      if (!frame) delay = 2000;
      pollTimer = setTimeout(() => poll(epoch), delay);
    }

    function triggerFallback() {
      setDesktop(false);
      failed = true;
      active = false;
      stopLoop();
      if (typeof onFallback === 'function') onFallback();
    }

    function ensureGL() {
      if (failed) return false;
      if (gl) return true;
      const res = initGL(canvas, GLASS_FRAG_SRC, false);
      if (!res) {
        triggerFallback();
        return false;
      }
      gl = res.gl;
      prog = res.prog;
      uniforms = {
        res: gl.getUniformLocation(prog, 'u_res'),
        live: gl.getUniformLocation(prog, 'u_live'),
        box: gl.getUniformLocation(prog, 'u_box'),
        radius: gl.getUniformLocation(prog, 'u_radius'),
        edge: gl.getUniformLocation(prog, 'u_edge'),
        ear: gl.getUniformLocation(prog, 'u_ear'),
        open: gl.getUniformLocation(prog, 'u_open'),
        dark: gl.getUniformLocation(prog, 'u_dark'),
        pointer: gl.getUniformLocation(prog, 'u_pointer'),
        hover: gl.getUniformLocation(prog, 'u_hover'),
        pulse: gl.getUniformLocation(prog, 'u_pulse'),
      };
      canvas.addEventListener('webglcontextlost', e => {
        e.preventDefault();
        triggerFallback();
      }, { once: true });
      return true;
    }

    function stopLoop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    function drawFrame(now) {
      rafId = null;
      if (!active || failed || !ensureGL()) return;

      const reduced = prefersReducedMotion();
      const lerp = reduced ? 1 : 0.22;
      currPointer.x += (targetPointer.x - currPointer.x) * lerp;
      currPointer.y += (targetPointer.y - currPointer.y) * lerp;
      currHover += (targetHover - currHover) * lerp;
      currOpen += (targetOpen - currOpen) * (reduced ? 1 : 0.18);

      const rect = notchEl.getBoundingClientRect();
      const side = edge === 'left' || edge === 'right';
      const ear = 10;
      const boxW = Math.max(1, rect.width);
      const boxH = Math.max(1, rect.height);
      const cssW = boxW + (side ? 0 : 2 * ear);
      const cssH = boxH + (side ? 2 * ear : 0);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixW = Math.max(1, Math.round(cssW * dpr));
      const pixH = Math.max(1, Math.round(cssH * dpr));

      if (pixW !== lastW || pixH !== lastH) {
        canvas.width = pixW;
        canvas.height = pixH;
        lastW = pixW;
        lastH = pixH;
      }

      const cs = getComputedStyle(notchEl);
      const radius = parseFloat(edge === 'bottom' ? cs.borderTopLeftRadius : edge === 'left' ? cs.borderTopRightRadius : edge === 'right' ? cs.borderTopLeftRadius : cs.borderBottomLeftRadius) || (targetOpen ? 22 : 14);
      const pulse = !reduced && now < transitionUntil ? Math.sin(Math.min(1, (transitionUntil - now) / 480) * Math.PI) : 0;

      gl.viewport(0, 0, pixW, pixH);

      gl.useProgram(prog);
      gl.uniform2f(uniforms.res, cssW, cssH);
      gl.uniform1f(uniforms.live, live ? 1 : 0);
      gl.uniform2f(uniforms.box, boxW, boxH);
      gl.uniform1f(uniforms.radius, radius);
      gl.uniform1f(uniforms.edge, EDGE_INDEX[edge] ?? 0);
      gl.uniform1f(uniforms.ear, ear);
      gl.uniform1f(uniforms.open, currOpen);
      gl.uniform1f(uniforms.dark, isDarkScheme() ? 1.0 : 0.0);
      gl.uniform2f(uniforms.pointer, currPointer.x, currPointer.y);
      gl.uniform1f(uniforms.hover, currHover);
      gl.uniform1f(uniforms.pulse, pulse);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      const moving = !reduced && (
        now < transitionUntil ||
        Math.abs(targetPointer.x - currPointer.x) > 0.0015 ||
        Math.abs(targetPointer.y - currPointer.y) > 0.0015 ||
        Math.abs(targetHover - currHover) > 0.004 ||
        Math.abs(targetOpen - currOpen) > 0.004
      );
      if (moving) {
        rafId = requestAnimationFrame(drawFrame);
      }
    }

    function scheduleRender() {
      if (!active || failed) return;
      if (rafId === null) {
        rafId = requestAnimationFrame(drawFrame);
      }
    }

    function triggerTransition(ms = 500) {
      if (!active || failed) return;
      if (!prefersReducedMotion()) {
        transitionUntil = Math.max(transitionUntil, performance.now() + ms);
      }
      scheduleRender();
    }

    function onPointerMove(e) {
      if (!active || failed) return;
      if (motion.matches) return;
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      targetPointer.x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      targetPointer.y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      targetHover = 1;
      scheduleRender();
    }

    function onPointerLeave() {
      if (!active || failed) return;
      targetHover = 0;
      targetPointer = { x: 0.35, y: 0.28 };
      scheduleRender();
    }

    notchEl.addEventListener('pointermove', onPointerMove, { passive: true });
    notchEl.addEventListener('pointerleave', onPointerLeave, { passive: true });

    light.addEventListener('change', scheduleRender);

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => {
        scheduleRender();
        if (requested && !reading && performance.now() - lastRead >= 45) {
          clearTimeout(pollTimer);
          poll(generation);
        }
      }).observe(notchEl);
    }

    return {
      setDesktop,
      setActive(on) {
        if (!on) setDesktop(false);
        if (on && failed) {
          if (typeof onFallback === 'function') onFallback();
          return false;
        }
        active = Boolean(on);
        if (!active) {
          stopLoop();
          if (gl) {
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
          }
          return true;
        }
        if (!ensureGL()) return false;
        scheduleRender();
        return true;
      },
      setEdge(nextEdge) {
        edge = nextEdge || 'top';
        scheduleRender();
      },
      setOpen(isOpen) {
        targetOpen = isOpen ? 1 : 0;
        triggerTransition(520);
      },
      notifyResize() {
        scheduleRender();
      },
      renderNow() {
        scheduleRender();
      },
    };
  }

  function createSettingsRenderer({ canvas, onFallback }) {
    let textureKey = '';
    let active = false;
    let failed = false;
    let gl = null;
    let prog = null;
    let uniforms = null;
    let rafId = null;
    let targetPointer = { x: 0.25, y: 0.18 };
    let currPointer = { x: 0.25, y: 0.18 };
    let targetHover = 0;
    let currHover = 0;
    let lastW = 0;
    let lastH = 0;

    function triggerFallback() {
      failed = true;
      active = false;
      stopLoop();
      if (typeof onFallback === 'function') onFallback();
    }

    function ensureGL() {
      if (failed) return false;
      if (gl) return true;
      const res = initGL(canvas, GLASS_FRAG_SRC, false);
      if (!res) {
        triggerFallback();
        return false;
      }
      gl = res.gl;
      prog = res.prog;
      uniforms = {
        layer: gl.getUniformLocation(prog, 'u_layer'),
        rect: gl.getUniformLocation(prog, 'u_rect'),
        radius: gl.getUniformLocation(prog, 'u_radius'),
        res: gl.getUniformLocation(prog, 'u_res'),
        dark: gl.getUniformLocation(prog, 'u_dark'),
        pointer: gl.getUniformLocation(prog, 'u_pointer'),
        hover: gl.getUniformLocation(prog, 'u_hover'),
      };
      gl.uniform1f(gl.getUniformLocation(prog, 'u_live'), 1);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_open'), 1);
      canvas.addEventListener('webglcontextlost', e => {
        e.preventDefault();
        triggerFallback();
      }, { once: true });
      return true;
    }

    function stopLoop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    function drawFrame() {
      rafId = null;
      if (!active || failed || !ensureGL()) return;

      const reduced = prefersReducedMotion();
      const lerp = reduced ? 1 : 0.18;
      currPointer.x += (targetPointer.x - currPointer.x) * lerp;
      currPointer.y += (targetPointer.y - currPointer.y) * lerp;
      currHover += (targetHover - currHover) * lerp;

      const cssW = Math.max(1, window.innerWidth);
      const cssH = Math.max(1, window.innerHeight);
      const dpr = Math.min(1, 1080 / Math.max(cssW, cssH));
      const pixW = Math.max(1, Math.round(cssW * dpr));
      const pixH = Math.max(1, Math.round(cssH * dpr));
      if (pixW !== lastW || pixH !== lastH) {
        canvas.width = pixW;
        canvas.height = pixH;
        lastW = pixW;
        lastH = pixH;
      }

      const key = [pixW, pixH, isDarkScheme()].join(':');
      if (textureKey !== key) {
        const scene = wallpaper(pixW, pixH, isDarkScheme());
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scene);
        textureKey = key;
      }
      gl.viewport(0, 0, pixW, pixH);
      gl.useProgram(prog);
      gl.uniform2f(uniforms.res, cssW, cssH);
      gl.uniform1f(uniforms.dark, isDarkScheme() ? 1.0 : 0.0);
      gl.uniform2f(uniforms.pointer, currPointer.x, currPointer.y);
      gl.uniform1f(uniforms.hover, currHover);
      gl.uniform1f(uniforms.layer, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Clip each pass to a visible lens. The HTML foreground never enters the texture.
      gl.enable(gl.SCISSOR_TEST);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(uniforms.layer, 2);
      const sx = pixW / canvas.clientWidth, sy = pixH / canvas.clientHeight;
      gl.uniform2f(uniforms.res, canvas.clientWidth, canvas.clientHeight);
      for (const node of document.querySelectorAll('.tabs, .group, .card')) {
        const r = node.getBoundingClientRect();
        if (!r.width || r.bottom < 0 || r.top > cssH) continue;
        gl.scissor(Math.floor(r.left*sx), Math.floor(pixH-r.bottom*sy), Math.ceil(r.width*sx)+1, Math.ceil(r.height*sy)+1);
        gl.uniform4f(uniforms.rect, r.left+r.width/2, r.top+r.height/2, r.width/2, r.height/2);
        gl.uniform1f(uniforms.radius, Math.min(r.height/2, parseFloat(getComputedStyle(node).borderTopLeftRadius) || 16));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.disable(gl.BLEND);
      gl.disable(gl.SCISSOR_TEST);

      const moving = !reduced && (
        Math.abs(targetPointer.x - currPointer.x) > 0.0015 ||
        Math.abs(targetPointer.y - currPointer.y) > 0.0015 ||
        Math.abs(targetHover - currHover) > 0.005
      );
      if (moving) rafId = requestAnimationFrame(drawFrame);
    }

    function scheduleRender() {
      if (!active || failed) return;
      if (rafId === null) rafId = requestAnimationFrame(drawFrame);
    }

    window.addEventListener('pointermove', e => {
      if (!active || failed || motion.matches) return;
      targetPointer.x = Math.max(0, Math.min(1, e.clientX / Math.max(1, window.innerWidth)));
      targetPointer.y = Math.max(0, Math.min(1, e.clientY / Math.max(1, window.innerHeight)));
      targetHover = 1;
      scheduleRender();
    }, { passive: true });
    document.addEventListener('pointerleave', () => {
      if (!active || failed) return;
      targetHover = 0;
      scheduleRender();
    }, { passive: true });
    window.addEventListener('scroll', scheduleRender, { passive: true });
    new ResizeObserver(scheduleRender).observe(document.body);
    new MutationObserver(scheduleRender).observe(document.querySelector('.shell'), {
      subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'],
    });
    window.addEventListener('resize', () => scheduleRender(), { passive: true });

    light.addEventListener('change', scheduleRender);

    return {
      setActive(on) {
        if (on && failed) {
          if (typeof onFallback === 'function') onFallback();
          return false;
        }
        active = Boolean(on);
        if (!active) {
          stopLoop();
          return true;
        }
        if (!ensureGL()) return false;
        scheduleRender();
        return true;
      },
      renderNow() {
        scheduleRender();
      },
    };
  }

  window.LiquidGlass = { createNotchRenderer, createSettingsRenderer };
})();
