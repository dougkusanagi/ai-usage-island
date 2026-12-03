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
  const NOTCH_FRAG_SRC = `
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
      return max(shape, -p.y);
    }

    // Campo de iluminação ambiente suave refratado pelo vidro
    vec3 envColor(vec2 uv, float dark) {
      vec2 p1 = vec2(0.22, 0.18);
      vec2 p2 = vec2(0.82, 0.25);
      vec2 p3 = vec2(0.50, 0.88);
      float g1 = exp(-dot(uv - p1, uv - p1) * 3.8);
      float g2 = exp(-dot(uv - p2, uv - p2) * 3.4);
      float g3 = exp(-dot(uv - p3, uv - p3) * 3.0);

      if (dark > 0.5) {
        vec3 base = mix(vec3(0.055, 0.065, 0.095), vec3(0.032, 0.036, 0.055), uv.y);
        base += vec3(0.18, 0.42, 0.68) * g1 * 0.34;
        base += vec3(0.55, 0.32, 0.62) * g2 * 0.24;
        base += vec3(0.22, 0.48, 0.56) * g3 * 0.18;
        return base;
      } else {
        vec3 base = mix(vec3(0.97, 0.98, 1.00), vec3(0.91, 0.93, 0.97), uv.y);
        base += vec3(0.10, 0.22, 0.38) * g1 * 0.14;
        base += vec3(0.24, 0.14, 0.32) * g2 * 0.10;
        base += vec3(0.08, 0.22, 0.28) * g3 * 0.08;
        return clamp(base, 0.0, 1.0);
      }
    }

    void main() {
      // Origem topo-esquerda em CSS px
      vec2 px = vec2(v_uv.x * u_res.x, (1.0 - v_uv.y) * u_res.y);
      float halfW, depth;
      vec2 p = toCanonical(px, halfW, depth);

      float sdf = sdNotch(p, halfW, depth, u_radius, u_ear);
      float mask = 1.0 - smoothstep(-0.75, 0.75, sdf);
      if (mask <= 0.001) {
        gl_FragColor = vec4(0.0);
        return;
      }

      // Gradiente 2D da SDF para normal de menisco 3D
      float eps = 0.85;
      float gx = sdNotch(p + vec2(eps, 0.0), halfW, depth, u_radius, u_ear)
               - sdNotch(p - vec2(eps, 0.0), halfW, depth, u_radius, u_ear);
      float gy = sdNotch(p + vec2(0.0, eps), halfW, depth, u_radius, u_ear)
               - sdNotch(p - vec2(0.0, eps), halfW, depth, u_radius, u_ear);
      vec2 grad = normalize(vec2(gx, gy) + 1e-5);

      // Perfil curvo da borda do vidro líquido
      float bevel = mix(8.5, 20.0, u_open);
      float edgeT = clamp(1.0 + sdf / bevel, 0.0, 1.0);
      // Evita borda especular falsa junto à aresta encostada na tela (p.y == 0)
      float screenAttach = smoothstep(0.0, 2.5, p.y);
      float curve = smoothstep(0.0, 1.0, edgeT);

      vec3 N = normalize(vec3(grad * curve * 0.92, sqrt(max(0.06, 1.0 - curve * curve * 0.84))));
      vec3 V = vec3(0.0, 0.0, 1.0);
      float ndotv = max(dot(N, V), 0.0);

      // Fresnel (Schlick)
      float fresnel = pow(1.0 - ndotv, 2.8);

      // Refração com dispersão cromática RGB sutil nas bordas curvas
      vec2 uvTop = vec2(v_uv.x, 1.0 - v_uv.y);
      vec2 refractDir = N.xy * (0.045 + 0.035 * u_open + 0.025 * u_pulse);
      float disp = (0.014 + 0.012 * u_hover + 0.015 * u_pulse) * (0.35 + 0.65 * fresnel);

      vec3 colR = envColor(uvTop + refractDir * (1.0 - disp), u_dark);
      vec3 colG = envColor(uvTop + refractDir, u_dark);
      vec3 colB = envColor(uvTop + refractDir * (1.0 + disp), u_dark);
      vec3 refracted = vec3(colR.r, colG.g, colB.b);

      // Filete prismático sutil concentrado no menisco externo
      float rimBand = smoothstep(0.52, 0.98, edgeT) * (1.0 - smoothstep(0.96, 1.0, edgeT)) * screenAttach;
      vec3 prism = vec3(
        0.5 + 0.5 * sin(grad.x * 2.4 + 0.4 + u_pointer.x * 2.0),
        0.5 + 0.5 * sin(grad.x * 2.4 + 2.4 + u_pointer.x * 2.0),
        0.5 + 0.5 * sin(grad.x * 2.4 + 4.4 + u_pointer.x * 2.0)
      );
      float prismAmt = (u_dark > 0.5 ? 0.22 : 0.16) * (0.6 + 0.4 * u_hover + 0.35 * u_pulse);

      // Reflexo especular dinâmico ligado ao ponteiro + luz zenital suave
      vec2 ptrPos = mix(vec2(0.32, 0.22), u_pointer, 0.78);
      vec3 L1 = normalize(vec3((ptrPos - uvTop) * 1.9, 0.68));
      vec3 H1 = normalize(L1 + V);
      float specTight = pow(max(dot(N, H1), 0.0), 42.0);
      float specSoft = pow(max(dot(N, H1), 0.0), 8.0);

      vec3 L2 = normalize(vec3(-0.35, -0.55, 0.75));
      vec3 H2 = normalize(L2 + V);
      float specZenith = pow(max(dot(N, H2), 0.0), 18.0);

      // Brilho localizado suave sob o ponteiro
      float ptrDist = length((uvTop - u_pointer) * vec2(u_res.x / max(u_res.y, 1.0), 1.0));
      float ptrGlow = exp(-ptrDist * ptrDist * 5.2) * (0.25 + 0.75 * u_hover);

      // Composição final calibrada para preservar contraste >= 4.5:1 no conteúdo
      float rimFocus = mix(0.18, 1.0, edgeT);
      vec3 glassCol;
      float baseAlpha;
      if (u_dark > 0.5) {
        vec3 deep = vec3(0.032, 0.037, 0.054);
        glassCol = mix(deep, refracted, 0.42 + 0.40 * fresnel);
        glassCol += prism * rimBand * prismAmt;
        glassCol += vec3(0.76, 0.86, 1.0) * (fresnel * 0.28 * screenAttach);
        glassCol += vec3(0.92, 0.96, 1.0) * (specTight * (0.28 + 0.22 * u_hover) * rimFocus + specSoft * 0.04 * u_hover * rimFocus + specZenith * 0.08 * rimFocus);
        glassCol += vec3(0.45, 0.72, 1.0) * (ptrGlow * 0.06 * rimFocus);
        // Contorno especular fino de 1px na borda livre
        float stroke = smoothstep(-1.5, -0.25, sdf) * screenAttach;
        glassCol += mix(vec3(0.68, 0.80, 1.0), prism * 0.85 + 0.35, 0.35) * stroke * 0.44;
        baseAlpha = mix(0.80, 0.92, clamp(fresnel * 0.7 + stroke * 0.5, 0.0, 1.0));
      } else {
        vec3 bright = vec3(0.955, 0.962, 0.980);
        glassCol = mix(bright, refracted, 0.45 + 0.34 * fresnel);
        glassCol += (prism - 0.35) * rimBand * prismAmt;
        glassCol += vec3(1.0) * (fresnel * 0.32 * screenAttach + specTight * (0.36 + 0.18 * u_hover) * rimFocus + specZenith * 0.12 * rimFocus);
        glassCol += vec3(0.88, 0.94, 1.0) * (ptrGlow * 0.05 * rimFocus);
        // Borda dupla clara: destaque interno branco + linha externa suave para contraste sobre fundos claros
        float innerRim = smoothstep(-2.4, -0.9, sdf) * (1.0 - smoothstep(-0.9, -0.1, sdf)) * screenAttach;
        float outerStroke = smoothstep(-1.2, -0.1, sdf) * screenAttach;
        glassCol += vec3(1.0) * innerRim * 0.45;
        glassCol = mix(glassCol, vec3(0.62, 0.66, 0.74), outerStroke * 0.34);
        baseAlpha = mix(0.80, 0.92, clamp(fresnel * 0.5 + outerStroke * 0.5, 0.0, 1.0));
      }

      gl_FragColor = vec4(clamp(glassCol, 0.0, 1.0), baseAlpha * mask);
    }
  `;

  // Shader Liquid Glass sutil para o fundo da janela de Configurações
  const SETTINGS_FRAG_SRC = `
    precision highp float;
    varying vec2 v_uv;

    uniform vec2 u_res;
    uniform float u_dark;
    uniform vec2 u_pointer;
    uniform float u_hover;

    void main() {
      vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
      float aspect = u_res.x / max(u_res.y, 1.0);

      // Lentes líquidas suaves e cáusticas muito discretas
      vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
      vec2 ptr = (u_pointer - 0.5) * vec2(aspect, 1.0);

      float w1 = sin(p.x * 3.1 + p.y * 2.2) * cos(p.y * 2.6 - p.x * 1.7);
      float w2 = sin(length(p - vec2(-0.35, -0.25)) * 5.2) * 0.5 + 0.5;
      float ptrDist = length(p - ptr);
      float ptrSpec = exp(-ptrDist * ptrDist * 3.2) * (0.35 + 0.65 * u_hover);

      // Fresnel sutil próximo às bordas da janela
      vec2 edgeD = min(uv, 1.0 - uv);
      float borderDist = min(edgeD.x * aspect, edgeD.y);
      float edgeFresnel = pow(clamp(1.0 - borderDist * 4.5, 0.0, 1.0), 2.4);

      // Dispersão cromática bem sutil nas bordas
      vec3 prism = vec3(
        0.5 + 0.5 * sin(uv.x * 5.0 + 0.3 + u_pointer.x),
        0.5 + 0.5 * sin(uv.x * 5.0 + 2.3 + u_pointer.x),
        0.5 + 0.5 * sin(uv.x * 5.0 + 4.3 + u_pointer.x)
      );

      vec3 col;
      if (u_dark > 0.5) {
        vec3 base = mix(vec3(0.036, 0.042, 0.062), vec3(0.028, 0.030, 0.044), uv.y);
        col = base;
        col += vec3(0.06, 0.16, 0.30) * exp(-dot(uv - vec2(0.18, 0.12), uv - vec2(0.18, 0.12)) * 3.5);
        col += vec3(0.18, 0.09, 0.26) * exp(-dot(uv - vec2(0.84, 0.22), uv - vec2(0.84, 0.22)) * 3.2);
        col += vec3(0.05, 0.16, 0.20) * exp(-dot(uv - vec2(0.55, 0.88), uv - vec2(0.55, 0.88)) * 3.0);
        col += vec3(0.025, 0.038, 0.055) * (w1 * 0.5 + 0.5) * 0.55;
        col += vec3(0.14, 0.26, 0.42) * ptrSpec * 0.22;
        col += mix(vec3(0.24, 0.38, 0.56), prism * 0.42, 0.45) * edgeFresnel * 0.28;
      } else {
        vec3 base = mix(vec3(0.935, 0.948, 0.975), vec3(0.915, 0.925, 0.955), uv.y);
        col = base;
        col += vec3(0.03, 0.07, 0.14) * (1.0 - exp(-dot(uv - vec2(0.20, 0.14), uv - vec2(0.20, 0.14)) * 2.0)) * -0.10;
        col += vec3(0.45, 0.72, 1.0) * exp(-dot(uv - vec2(0.18, 0.12), uv - vec2(0.18, 0.12)) * 3.4) * 0.14;
        col += vec3(0.76, 0.56, 0.96) * exp(-dot(uv - vec2(0.84, 0.24), uv - vec2(0.84, 0.24)) * 3.2) * 0.12;
        col += vec3(0.95, 0.76, 0.58) * exp(-dot(uv - vec2(0.52, 0.88), uv - vec2(0.52, 0.88)) * 3.2) * 0.10;
        col += vec3(0.02) * (w1 * 0.5 + 0.5) * w2;
        col += vec3(1.0) * ptrSpec * 0.18;
        col += mix(vec3(1.0), prism * 0.45 + 0.55, 0.35) * edgeFresnel * 0.24;
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `;

  const EDGE_INDEX = { top: 0, bottom: 1, left: 2, right: 3 };

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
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

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function isDarkScheme() {
    return !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
  }

  function initGL(canvas, fragSrc, premultipliedAlpha) {
    const opts = { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha, preserveDrawingBuffer: false, powerPreference: 'low-power' };
    const gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    if (!gl) return null;
    const prog = createProgram(gl, VERT_SRC, fragSrc);
    if (!prog) return null;
    gl.useProgram(prog);
    setupQuad(gl, prog);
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

    function triggerFallback() {
      failed = true;
      active = false;
      stopLoop();
      if (typeof onFallback === 'function') onFallback();
    }

    function ensureGL() {
      if (failed) return false;
      if (gl) return true;
      const res = initGL(canvas, NOTCH_FRAG_SRC, false);
      if (!res) {
        triggerFallback();
        return false;
      }
      gl = res.gl;
      prog = res.prog;
      uniforms = {
        res: gl.getUniformLocation(prog, 'u_res'),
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
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(prog);
      gl.uniform2f(uniforms.res, cssW, cssH);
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

    const mqScheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
    if (mqScheme) {
      const onThemeChange = () => scheduleRender();
      if (mqScheme.addEventListener) mqScheme.addEventListener('change', onThemeChange);
      else mqScheme.addListener(onThemeChange);
    }

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => scheduleRender()).observe(notchEl);
    }

    return {
      setActive(on) {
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
        triggerTransition(480);
      },
      renderNow() {
        scheduleRender();
      },
    };
  }

  function createSettingsRenderer({ canvas, onFallback }) {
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
      const res = initGL(canvas, SETTINGS_FRAG_SRC, true);
      if (!res) {
        triggerFallback();
        return false;
      }
      gl = res.gl;
      prog = res.prog;
      uniforms = {
        res: gl.getUniformLocation(prog, 'u_res'),
        dark: gl.getUniformLocation(prog, 'u_dark'),
        pointer: gl.getUniformLocation(prog, 'u_pointer'),
        hover: gl.getUniformLocation(prog, 'u_hover'),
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
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const pixW = Math.max(1, Math.round(cssW * dpr));
      const pixH = Math.max(1, Math.round(cssH * dpr));
      if (pixW !== lastW || pixH !== lastH) {
        canvas.width = pixW;
        canvas.height = pixH;
        lastW = pixW;
        lastH = pixH;
      }

      gl.viewport(0, 0, pixW, pixH);
      gl.useProgram(prog);
      gl.uniform2f(uniforms.res, cssW, cssH);
      gl.uniform1f(uniforms.dark, isDarkScheme() ? 1.0 : 0.0);
      gl.uniform2f(uniforms.pointer, currPointer.x, currPointer.y);
      gl.uniform1f(uniforms.hover, currHover);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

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
      if (!active || failed) return;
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
    window.addEventListener('resize', () => scheduleRender(), { passive: true });

    const mqScheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
    if (mqScheme) {
      const onThemeChange = () => scheduleRender();
      if (mqScheme.addEventListener) mqScheme.addEventListener('change', onThemeChange);
      else mqScheme.addListener(onThemeChange);
    }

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
