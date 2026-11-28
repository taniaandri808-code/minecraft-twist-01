/* AETHER — in-game HUD: hotbar, crosshair, gravity gauge, clock, hints. */
window.HUD = (function () {
  'use strict';

  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function shade(c, k) {
    return [U.clamp(c[0] * k, 0, 255), U.clamp(c[1] * k, 0, 255), U.clamp(c[2] * k, 0, 255)];
  }

  function drawCube(ctx, cx, cy, size, def, alpha) {
    if (!def) return;
    var w = size * 0.5, h = size * 0.56;
    var top = def.top, side = def.side;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    // top
    ctx.beginPath();
    ctx.moveTo(0, -h * 0.92);
    ctx.lineTo(w, -h * 0.5);
    ctx.lineTo(0, -h * 0.08);
    ctx.lineTo(-w, -h * 0.5);
    ctx.closePath();
    ctx.fillStyle = U.rgb(top);
    ctx.fill();
    // left
    ctx.beginPath();
    ctx.moveTo(-w, -h * 0.5);
    ctx.lineTo(0, -h * 0.08);
    ctx.lineTo(0, h * 0.86);
    ctx.lineTo(-w, h * 0.44);
    ctx.closePath();
    ctx.fillStyle = U.rgb(shade(side, 0.74));
    ctx.fill();
    // right
    ctx.beginPath();
    ctx.moveTo(w, -h * 0.5);
    ctx.lineTo(0, -h * 0.08);
    ctx.lineTo(0, h * 0.86);
    ctx.lineTo(w, h * 0.44);
    ctx.closePath();
    ctx.fillStyle = U.rgb(shade(side, 0.93));
    ctx.fill();
    // seams
    ctx.strokeStyle = 'rgba(8,14,22,' + (0.28 * (alpha == null ? 1 : alpha)).toFixed(3) + ')';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-w, -h * 0.5); ctx.lineTo(0, -h * 0.08); ctx.lineTo(w, -h * 0.5);
    ctx.moveTo(0, -h * 0.08); ctx.lineTo(0, h * 0.86);
    ctx.stroke();
    ctx.restore();
  }

  function drawSunIcon(ctx, cx, cy, r, night, t) {
    if (night > 0.55) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 6.2832);
      ctx.fillStyle = 'rgba(226,238,255,0.95)';
      ctx.fill();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(cx + r * 0.55, cy - r * 0.4, r * 0.86, 0, 6.2832);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.06);
      ctx.strokeStyle = 'rgba(255,224,150,0.9)';
      ctx.lineWidth = 1.4;
      for (var i = 0; i < 8; i++) {
        var a = i / 8 * 6.2832;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (r + 2), Math.sin(a) * (r + 2));
        ctx.lineTo(Math.cos(a) * (r + 4.5), Math.sin(a) * (r + 4.5));
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, 6.2832);
      ctx.fillStyle = 'rgba(255,214,130,0.95)';
      ctx.fill();
      ctx.restore();
    }
  }

  function render(ctx, W, H, g) {
    var s = U.clamp(Math.min(W / 1440, H / 900), 0.62, 2.2);
    var canTrack = 'letterSpacing' in ctx;
    if (canTrack) ctx.letterSpacing = (1.6 * s).toFixed(2) + 'px';
    var night = Renderer.atmo.night;
    var p = g.player;

    // ---------------------------------------------------------- crosshair
    if (g.mode === 'play') {
      var cx = W / 2, cy = H / 2;
      var gap = 4 * s, len = 8 * s;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 3 * s;
      ctx.beginPath();
      ctx.moveTo(cx - gap - len, cy); ctx.lineTo(cx - gap, cy);
      ctx.moveTo(cx + gap, cy); ctx.lineTo(cx + gap + len, cy);
      ctx.moveTo(cx, cy - gap - len); ctx.lineTo(cx, cy - gap);
      ctx.moveTo(cx, cy + gap); ctx.lineTo(cx, cy + gap + len);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.6 * s;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath(); ctx.arc(cx, cy, 1.2 * s, 0, 6.2832); ctx.fill();
      ctx.restore();
    }

    // ---------------------------------------------------------- hotbar
    var n = g.hotbar.length;
    var slot = 54 * s;
    var gapS = 6 * s;
    var totalW = n * slot + (n - 1) * gapS;
    var x0 = (W - totalW) / 2;
    var y0 = H - slot - 26 * s;
    for (var i = 0; i < n; i++) {
      var x = x0 + i * (slot + gapS);
      var sel = i === g.sel;
      ctx.save();
      if (sel) {
        ctx.shadowColor = 'rgba(140,220,255,0.55)';
        ctx.shadowBlur = 18 * s;
      }
      rr(ctx, x, y0 - (sel ? 3 * s : 0), slot, slot, 10 * s);
      ctx.fillStyle = sel ? 'rgba(28,44,62,0.82)' : 'rgba(10,16,26,0.52)';
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = sel ? 2 : 1;
      ctx.strokeStyle = sel ? 'rgba(215,242,255,0.92)' : 'rgba(255,255,255,0.16)';
      ctx.stroke();
      if (sel) {
        rr(ctx, x + 2 * s, y0 - 1 * s, slot - 4 * s, slot - 4 * s, 8 * s);
        ctx.strokeStyle = 'rgba(120,205,255,0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
      drawCube(ctx, x + slot / 2, y0 + slot / 2 + (sel ? -1 * s : 0), slot * 0.66, World.BLOCKS[g.hotbar[i]], 1);
      // index
      ctx.font = '600 ' + (9 * s).toFixed(1) + 'px ui-monospace, Menlo, monospace';
      ctx.fillStyle = sel ? 'rgba(230,245,255,0.9)' : 'rgba(200,220,240,0.45)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(String(i + 1), x + 6 * s, y0 + 5 * s + (sel ? -3 * s : 0));
    }

    // selected item name
    var name = World.BLOCKS[g.hotbar[g.sel]].name.toUpperCase();
    ctx.font = '700 ' + (11 * s).toFixed(1) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillText(name, W / 2 + 1, y0 - 12 * s + 1);
    ctx.fillStyle = 'rgba(232,244,255,0.95)';
    ctx.fillText(name, W / 2, y0 - 12 * s);

    // ---------------------------------------------------------- gravity pill
    var gx = 28 * s, gy = H - 72 * s;
    var inverted = p.grav < 0;
    var accent = inverted ? [124, 232, 255] : [190, 208, 224];
    var pw = 178 * s, ph = 44 * s;
    rr(ctx, gx, gy, pw, ph, 12 * s);
    ctx.fillStyle = inverted ? 'rgba(18,44,58,0.72)' : 'rgba(10,16,26,0.5)';
    ctx.fill();
    ctx.strokeStyle = inverted ? 'rgba(124,232,255,0.55)' : 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // arrow
    ctx.save();
    ctx.translate(gx + 26 * s, gy + ph / 2);
    if (inverted) ctx.rotate(Math.PI);
    ctx.fillStyle = U.rgb(accent);
    ctx.beginPath();
    ctx.moveTo(0, 9 * s); ctx.lineTo(-7 * s, -1 * s); ctx.lineTo(-2.5 * s, -1 * s);
    ctx.lineTo(-2.5 * s, -9 * s); ctx.lineTo(2.5 * s, -9 * s); ctx.lineTo(2.5 * s, -1 * s);
    ctx.lineTo(7 * s, -1 * s); ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + (9.5 * s).toFixed(1) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = U.rgba(accent, 0.65);
    ctx.fillText('GRAVITY', gx + 44 * s, gy + 15 * s);
    ctx.font = '800 ' + (13 * s).toFixed(1) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = U.rgba(accent, 0.98);
    ctx.fillText(inverted ? 'INVERTED' : 'NORMAL', gx + 44 * s, gy + 30 * s);
    ctx.font = '600 ' + (9 * s).toFixed(1) + 'px ui-monospace, Menlo, monospace';
    ctx.fillStyle = 'rgba(160,186,208,0.55)';
    ctx.textAlign = 'right';
    ctx.fillText('[G]', gx + pw - 12 * s, gy + ph / 2);

    if (p.fly) {
      var fx = gx, fy = gy - 40 * s;
      rr(ctx, fx, fy, 118 * s, 32 * s, 9 * s);
      ctx.fillStyle = 'rgba(12,20,32,0.55)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(190,232,255,0.3)';
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.font = '700 ' + (10 * s).toFixed(1) + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = 'rgba(200,232,250,0.9)';
      ctx.fillText('FLIGHT ON', fx + 14 * s, fy + 16 * s);
    }

    // ---------------------------------------------------------- clock
    var cw = 176 * s, chh = 46 * s;
    var cxr = W - cw - 28 * s, cyr = 26 * s;
    rr(ctx, cxr, cyr, cw, chh, 12 * s);
    ctx.fillStyle = 'rgba(10,16,26,0.5)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.13)';
    ctx.lineWidth = 1;
    ctx.stroke();
    drawSunIcon(ctx, cxr + 28 * s, cyr + chh / 2, 8 * s, night, g.clock);
    var hours = g.time * 24;
    var hh = Math.floor(hours);
    var mm = Math.floor((hours - hh) * 60);
    var timeStr = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + (17 * s).toFixed(1) + 'px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillStyle = 'rgba(238,247,255,0.96)';
    ctx.fillText(timeStr, cxr + 48 * s, cyr + chh / 2 - 1 * s);
    ctx.font = '700 ' + (8.5 * s).toFixed(1) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(160,190,212,0.7)';
    ctx.textAlign = 'right';
    ctx.fillText('DAY ' + g.dayCount, cxr + cw - 14 * s, cyr + chh / 2);

    // ---------------------------------------------------------- hints
    if (g.hints > 0 && g.mode === 'play') {
      var a = U.clamp(g.hints, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '600 ' + (10 * s).toFixed(1) + 'px ui-sans-serif, system-ui, sans-serif';
      if (canTrack) ctx.letterSpacing = (0.7 * s).toFixed(2) + 'px';
      var hintText = 'WASD MOVE  ·  SPACE JUMP  ·  G FLIP GRAVITY  ·  F FLY  ·  LMB BREAK  ·  RMB PLACE  ·  WHEEL SELECT';
      var hintW = Math.min(W - 56 * s, ctx.measureText(hintText).width + 28 * s);
      var hintH = 30 * s;
      ctx.fillStyle = 'rgba(6,10,18,0.45)';
      rr(ctx, 28 * s, 26 * s, hintW, hintH, 9 * s);
      ctx.fill();
      ctx.fillStyle = 'rgba(210,232,248,0.75)';
      ctx.fillText(hintText, 42 * s, 26 * s + hintH / 2 + 0.5);
      if (canTrack) ctx.letterSpacing = (1.6 * s).toFixed(2) + 'px';
      ctx.restore();
    }

    // ---------------------------------------------------------- toast
    if (g.msg && g.msg.t > 0) {
      var mt = g.msg;
      var dur = 2.4;
      var age = dur - mt.t;
      var alpha = Math.min(1, age * 5) * Math.min(1, mt.t * 2.2);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var ty = H * 0.2;
      ctx.font = '800 ' + (15 * s).toFixed(1) + 'px ui-sans-serif, system-ui, sans-serif';
      if (canTrack) ctx.letterSpacing = (3.2 * s).toFixed(2) + 'px';
      var txt = mt.text;
      var tw = ctx.measureText(txt).width;
      rr(ctx, W / 2 - tw / 2 - 22 * s, ty - 19 * s, tw + 44 * s, 38 * s, 10 * s);
      ctx.fillStyle = 'rgba(8,14,24,0.5)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(140,226,255,0.3)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = 'rgba(226,248,255,0.95)';
      ctx.fillText(txt, W / 2, ty);
      ctx.restore();
    }

    // ---------------------------------------------------------- flip flash
    if (g.flash > 0) {
      ctx.save();
      var fa = g.flash * 0.5;
      var grd = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.05, W / 2, H / 2, Math.max(W, H) * 0.7);
      grd.addColorStop(0, 'rgba(180,245,255,' + (fa * 0.9).toFixed(3) + ')');
      grd.addColorStop(0.35, 'rgba(120,200,255,' + (fa * 0.28).toFixed(3) + ')');
      grd.addColorStop(1, 'rgba(90,160,255,0)');
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  return { render: render, drawCube: drawCube, rr: rr };
})();
