/* Jade Three.js FX: scroll-reactive wireframe background + 3D crystal cursor.
   Requires local /assets/js/three.min.js (global THREE). CSP-safe: no eval, no external hosts. */
(function () {
  'use strict';
  var THREE = window.THREE;
  if (!THREE) return;

  var bgCanvas = document.getElementById('rcc-three-scroll-bg');
  var curCanvas = document.getElementById('rcc-three-cursor');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = window.matchMedia('(pointer: fine)').matches && window.matchMedia('(hover: hover)').matches;
  var JADE = { deep: 0x0b4639, mid: 0x168a6e, light: 0x6ee7b7 };

  function detectSoftwareGL() {
    try {
      var probe = document.createElement('canvas');
      var gl = probe.getContext('webgl2') || probe.getContext('webgl');
      if (!gl) return false;
      var dbg = gl.getExtension('WEBGL_debug_renderer_info');
      var str = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
      return /SwiftShader|llvmpipe|Software|Basic Render/i.test(str);
    } catch (e) {
      return false;
    }
  }
  var isSoftware = detectSoftwareGL();

  function makeRenderer(canvas, wantAA) {
    try {
      var r = new THREE.WebGLRenderer({
        canvas: canvas,
        alpha: true,
        antialias: Boolean(wantAA && !isSoftware),
        powerPreference: 'low-power',
        depth: true,
        stencil: false
      });
      r.setPixelRatio(isSoftware ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      r.setClearColor(0x000000, 0);
      return r;
    } catch (e) {
      return null;
    }
  }

  var layers = [];
  var rafId = 0;
  var running = false;

  /* ---------- scroll background ---------- */
  function initBackground() {
    if (!bgCanvas) return;
    var renderer = makeRenderer(bgCanvas, false);
    if (!renderer) return;
    renderer.setPixelRatio(1);
    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    camera.position.z = 14;

    var group = new THREE.Group();
    scene.add(group);
    var shapes = [
      new THREE.IcosahedronGeometry(5.2, 1),
      new THREE.OctahedronGeometry(3.4, 0),
      new THREE.TorusKnotGeometry(2.2, 0.35, 72, 8)
    ];
    var colors = [JADE.deep, JADE.mid, JADE.light];
    var meshes = shapes.map(function (g, i) {
      var m = new THREE.LineSegments(
        new THREE.WireframeGeometry(g),
        new THREE.LineBasicMaterial({ color: colors[i], transparent: true, opacity: i === 0 ? 0.32 : 0.2 })
      );
      m.position.set([-6, 8, 0][i], [2, -3, -6][i], [-2, -4, -8][i]);
      group.add(m);
      return m;
    });

    var count = 180;
    var pos = new Float32Array(count * 3);
    for (var i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 50;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 36;
      pos[i * 3 + 2] = -Math.random() * 30;
    }
    var pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    var points = new THREE.Points(
      pg,
      new THREE.PointsMaterial({ color: JADE.light, size: 0.07, transparent: true, opacity: 0.55, depthWrite: false })
    );
    scene.add(points);

    var target = 0;
    var current = 0;
    function onScroll() {
      var max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      target = (window.scrollY || 0) / max;
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    current = target;

    function resize() {
      var w = window.innerWidth;
      var h = window.innerHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    window.addEventListener('resize', resize, { passive: true });
    resize();

    var t = 0;
    var acc = 0;
    var interval = isSoftware ? 1 / 15 : 1 / 30;
    layers.push({
      canvas: bgCanvas,
      renderer: renderer,
      frame: function (dt) {
        acc += dt;
        if (acc < interval && dt > 0) return;
        var step = acc || 0.016;
        acc = 0;
        current += (target - current) * Math.min(1, step * 4);
        t += reduce ? 0 : step * 0.15;
        group.rotation.y = current * Math.PI * 2 + t;
        group.rotation.x = current * Math.PI * 0.8;
        camera.position.y = -current * 6;
        points.position.y = current * 8;
        points.rotation.y = t * 0.4;
        meshes.forEach(function (m, i) {
          m.rotation.z = t * (i + 1) * 0.5;
        });
        renderer.render(scene, camera);
      },
      dispose: function () {
        shapes.forEach(function (g) {
          g.dispose();
        });
        meshes.forEach(function (m) {
          m.geometry.dispose();
          m.material.dispose();
        });
        pg.dispose();
        points.material.dispose();
      }
    });
  }

  /* ---------- 3D cursor ---------- */
  function initCursor() {
    if (!curCanvas || !finePointer || reduce) return;
    var renderer = makeRenderer(curCanvas, true);
    if (!renderer) return;
    renderer.autoClear = false;
    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    camera.position.z = 20;
    scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    var dl = new THREE.DirectionalLight(0xffffff, 1.4);
    dl.position.set(3, 4, 6);
    scene.add(dl);

    var rig = new THREE.Group();
    scene.add(rig);
    var crystalGeo = new THREE.OctahedronGeometry(0.5, 0);
    var crystal = new THREE.Mesh(
      crystalGeo,
      new THREE.MeshStandardMaterial({
        color: JADE.mid,
        emissive: JADE.deep,
        metalness: 0.3,
        roughness: 0.25,
        flatShading: true
      })
    );
    var edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(crystalGeo),
      new THREE.LineBasicMaterial({ color: JADE.light })
    );
    crystal.add(edges);
    var ringGeo = new THREE.TorusGeometry(0.85, 0.018, 8, 56);
    var ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: JADE.light, transparent: true, opacity: 0.8 })
    );
    ring.rotation.x = Math.PI / 2.4;
    rig.add(crystal);
    rig.add(ring);
    rig.visible = false;

    var tx = -1;
    var ty = -1;
    var cx = 0;
    var cy = 0;
    var seen = false;
    var needsClear = false;
    var prevBox = null;

    window.addEventListener(
      'pointermove',
      function (e) {
        if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
        tx = e.clientX;
        ty = e.clientY;
        if (!seen) {
          seen = true;
          cx = tx;
          cy = ty;
        }
      },
      { passive: true }
    );
    document.documentElement.addEventListener(
      'pointerleave',
      function () {
        if (seen) needsClear = true;
        seen = false;
        rig.visible = false;
      },
      { passive: true }
    );

    var vw = window.innerWidth;
    var vh = window.innerHeight;
    function resize() {
      vw = window.innerWidth;
      vh = window.innerHeight;
      renderer.setSize(vw, vh, false);
      camera.aspect = vw / vh;
      camera.updateProjectionMatrix();
      prevBox = null;
    }
    window.addEventListener('resize', resize, { passive: true });
    resize();

    var v = new THREE.Vector3();
    function toWorld(px, py) {
      var ndcX = (px / vw) * 2 - 1;
      var ndcY = -(py / vh) * 2 + 1;
      v.set(ndcX, ndcY, 0.5).unproject(camera);
      var dir = v.sub(camera.position).normalize();
      var dist = -camera.position.z / dir.z;
      return camera.position.clone().add(dir.multiplyScalar(dist));
    }

    var t = 0;
    var PAD = 96;
    layers.push({
      canvas: curCanvas,
      renderer: renderer,
      frame: function (dt) {
        if (!seen) {
          if (needsClear) {
            renderer.setScissorTest(false);
            renderer.clear(true, true, false);
            needsClear = false;
            prevBox = null;
          }
          return;
        }
        cx += (tx - cx) * Math.min(1, dt * 14);
        cy += (ty - cy) * Math.min(1, dt * 14);
        var p = toWorld(cx, cy);
        rig.position.set(p.x, p.y, 0);
        rig.visible = true;
        t += dt;
        crystal.rotation.y = t * 1.6;
        crystal.rotation.x = t * 0.9;
        ring.rotation.z = t * 1.2;

        // Scissor-clear previous & current cursor bounds so we never rasterize unused full-screen pixels
        renderer.setScissorTest(true);
        var sx = Math.max(0, Math.floor(cx - PAD));
        var sy = Math.max(0, Math.floor(vh - cy - PAD));
        var sw = Math.min(vw - sx, PAD * 2);
        var sh = Math.min(vh - sy, PAD * 2);
        if (prevBox) {
          renderer.setScissor(prevBox.x, prevBox.y, prevBox.w, prevBox.h);
          renderer.clear(true, true, false);
        }
        if (sw > 0 && sh > 0) {
          renderer.setScissor(sx, sy, sw, sh);
          renderer.clear(true, true, false);
          renderer.render(scene, camera);
          prevBox = { x: sx, y: sy, w: sw, h: sh };
        }
      },
      dispose: function () {
        crystalGeo.dispose();
        crystal.material.dispose();
        edges.geometry.dispose();
        edges.material.dispose();
        ringGeo.dispose();
        ring.material.dispose();
      }
    });
  }

  /* ---------- loop ---------- */
  var last = 0;
  function loop(now) {
    if (!running) return;
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    for (var i = 0; i < layers.length; i++) layers[i].frame(dt);
    rafId = requestAnimationFrame(loop);
  }
  function start() {
    if (running || document.hidden || !layers.length) return;
    running = true;
    last = performance.now();
    rafId = requestAnimationFrame(loop);
  }
  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop();
    else start();
  });
  function disposeAll() {
    stop();
    layers.forEach(function (l) {
      try {
        l.dispose();
        l.renderer.dispose();
        l.renderer.forceContextLoss();
      } catch (e) {}
    });
    layers = [];
  }
  window.addEventListener('pagehide', disposeAll);
  window.addEventListener('beforeunload', disposeAll);

  function boot() {
    if (document.prerendering) {
      document.addEventListener('prerenderingchange', boot, { once: true });
      return;
    }
    initBackground();
    initCursor();
    layers.slice().forEach(function (layer) {
      layer.canvas.addEventListener(
        'webglcontextlost',
        function (e) {
          e.preventDefault();
          stop();
          try {
            layer.dispose();
          } catch (err) {}
          layers = layers.filter(function (l) {
            return l !== layer;
          });
          layer.canvas.style.display = 'none';
          if (layers.length) start();
        },
        false
      );
    });
    window.__rccThreeFx = {
      layers: function () {
        return layers.length;
      },
      running: function () {
        return running;
      }
    };
    if (reduce) {
      layers.forEach(function (l) {
        l.frame(0);
      });
      return;
    }
    start();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
