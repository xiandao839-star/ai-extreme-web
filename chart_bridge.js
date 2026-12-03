// AI extreme — Lightweight Charts v5.3 Bridge, Multi-Drawing Engine (Append-Only) & Label Collision Avoidance
(function () {
  const DRAWINGS_STORAGE_KEY = 'ai_extreme_drawings_v3';
  const LEGACY_V2_KEY = 'ai_extreme_drawings_v2';
  const LEGACY_SETUP_KEY = 'ai_extreme_active_setup';

  function normalizeTimeSec(t) {
    const n = Number(t);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n > 10000000000 ? Math.floor(n / 1000) : Math.floor(n);
  }

  function normalizeTimeframe(tf, fallback) {
    const raw = String(tf || '').toUpperCase().trim();
    if (!raw) {
      return fallback ? normalizeTimeframe(fallback, 'M15') : 'M15';
    }
    if (raw === 'ALL' || raw === '*') return 'ALL';
    if (raw === 'M5' || raw === '5M' || raw === '5') return 'M5';
    if (raw === 'M15' || raw === '15M' || raw === '15') return 'M15';
    if (raw === 'H1' || raw === '1H' || raw === '60') return 'H1';
    if (raw === 'H4' || raw === '4H' || raw === '240') return 'H4';
    return raw;
  }

  function drawingBucketKey(symbol, timeframe) {
    const sym = String(symbol || state.currentSym || 'BTCUSDT').toUpperCase().trim();
    const tf = normalizeTimeframe(timeframe, state.currentTf || 'M15');
    return `${sym}|${tf}`;
  }

  function getVisibleDrawingsFor(symbol, activeTf) {
    const sym = String(symbol || state.currentSym || 'BTCUSDT').toUpperCase().trim();
    const tf = normalizeTimeframe(activeTf, state.currentTf || 'M15');
    const exact = state.drawingsByKey[`${sym}|${tf}`] || [];
    if (tf === 'ALL') return exact.slice();
    const shared = state.drawingsByKey[`${sym}|ALL`] || [];
    if (shared.length === 0) return exact.slice();
    const seen = new Set(exact.map((x) => x.id));
    const merged = exact.slice();
    for (const item of shared) {
      if (!seen.has(item.id)) merged.push(item);
    }
    return merged;
  }

  function timeframeToSec(tf) {
    switch (normalizeTimeframe(tf, 'M15')) {
      case 'M5': return 300;
      case 'M15': return 900;
      case 'H1': return 3600;
      case 'H4': return 14400;
      default: return 900;
    }
  }

  function timeframeToBinanceInterval(tf) {
    switch ((tf || 'M15').toUpperCase()) {
      case 'M5': return '5m';
      case 'M15': return '15m';
      case 'H1': return '1h';
      case 'H4': return '4h';
      default: return '15m';
    }
  }

  function dashForStyle(style, fallback) {
    const s = String(style || '').toLowerCase();
    if (s === 'solid') return [];
    if (s === 'dotted') return [2, 3];
    if (s === 'dashed') return [5, 4];
    return fallback || [];
  }

  function lwcLineStyle(style) {
    const s = String(style || '').toLowerCase();
    if (s === 'dashed') return 2;
    if (s === 'dotted') return 3;
    return 0;
  }

  function formatZoneShortName(rawLabel, kind) {
    let s = String(rawLabel || '').trim();
    s = s.replace(/\([^)]*\)/g, '').replace(/[0-9][0-9.,–—\-\s$kKmM%]+/g, ' ').replace(/\s+/g, ' ').trim();
    const low = s.toLowerCase();
    const k = String(kind || '').toLowerCase();
    const isSupply = k === 'supply' || k === 'resistance' || k === 'bearish';
    if (!s) return isSupply ? 'Cung' : 'Cầu';
    if (low.includes('thanh khoản') || k === 'liquidity') return 'Thanh khoản';
    if (low.includes('order block') || low === 'ob' || k === 'ob') return isSupply ? 'Bearish OB' : 'Bullish OB';
    if (low.includes('fvg') || k === 'fvg') return isSupply ? 'Supply FVG' : 'Demand FVG';
    if (low.includes('hấp thụ') && low.includes('cầu')) return 'Cầu';
    if (low.includes('hấp thụ') && low.includes('cung')) return 'Cung';
    if (low.includes('tường mua') || low.includes('vùng cầu') || low.includes('cụm cầu')) return 'Cầu';
    if (low.includes('tường bán') || low.includes('vùng cung') || low.includes('cụm cung')) return 'Cung';
    s = s.replace(/^(vùng|cụm|khu vực)\s+/i, '').trim();
    if (!s) return isSupply ? 'Cung' : 'Cầu';
    if (s.length > 16) {
      const cut = s.slice(0, 16);
      const lastSpace = cut.lastIndexOf(' ');
      s = (lastSpace >= 6 ? cut.slice(0, lastSpace) : cut).trim();
    }
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function formatZonePrice(val, prec) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '';
    const p = n >= 1000 ? Math.min(prec, 2) : prec;
    return Number(n.toFixed(p)).toString();
  }

  function formatZonePill(z, prec) {
    const name = formatZoneShortName(z.label, z.kind);
    const lo = Math.min(Number(z.top), Number(z.bottom));
    const hi = Math.max(Number(z.top), Number(z.bottom));
    if (Number.isFinite(lo) && Number.isFinite(hi) && hi > 0) {
      return `${name} ${formatZonePrice(lo, prec)}–${formatZonePrice(hi, prec)}`;
    }
    return name;
  }

  // Convert a Unix timestamp (seconds) or barOffset into an X screen coordinate (supports future projections)
  function timeOrOffsetToX(chart, rawTime, barOffset) {
    const times = state.candleTimes || [];
    if (!chart || times.length === 0) return null;
    const ts = chart.timeScale();
    const step = state.tfSec || 900;
    const lastIdx = times.length - 1;

    if (barOffset !== undefined && barOffset !== null && Number.isFinite(Number(barOffset))) {
      return ts.logicalToCoordinate(lastIdx + Number(barOffset));
    }

    const tSec = normalizeTimeSec(rawTime);
    if (tSec <= 0) {
      return ts.timeToCoordinate(times[lastIdx]) ?? ts.logicalToCoordinate(lastIdx);
    }

    const bucket = Math.floor(tSec / step) * step;
    if (bucket < times[0]) {
      const logical = Math.max(-50, (bucket - times[0]) / step);
      return ts.logicalToCoordinate(logical);
    }
    if (bucket > times[lastIdx]) {
      const deltaBars = Math.min(80, (bucket - times[lastIdx]) / step);
      return ts.logicalToCoordinate(lastIdx + deltaBars);
    }

    let matchedIdx = lastIdx;
    for (let i = lastIdx; i >= 0; i--) {
      if (times[i] <= bucket) {
        matchedIdx = i;
        break;
      }
    }
    const exactX = ts.timeToCoordinate(times[matchedIdx]);
    return exactX !== null ? exactX : ts.logicalToCoordinate(matchedIdx);
  }

  function computeSetupBounds(chart, setup) {
    const times = state.candleTimes || [];
    if (!chart || !setup || times.length === 0) return null;
    const ts = chart.timeScale();
    const step = state.tfSec || 900;
    const rawStart = normalizeTimeSec(setup.timestamp || setup.t1);
    const lastIdx = times.length - 1;

    let startLogical = lastIdx;
    let exactBarTime = times[lastIdx];

    if (rawStart > 0) {
      const bucketStart = Math.floor(rawStart / step) * step;
      if (bucketStart <= times[0]) {
        startLogical = (bucketStart - times[0]) / step;
        exactBarTime = null;
      } else if (bucketStart >= times[lastIdx]) {
        startLogical = lastIdx;
        exactBarTime = times[lastIdx];
      } else {
        for (let i = lastIdx; i >= 0; i--) {
          if (times[i] <= bucketStart) {
            startLogical = i;
            exactBarTime = times[i];
            break;
          }
        }
      }
    }

    const spanBars = Number(setup.spanBars) > 4 ? Number(setup.spanBars) : 14;
    const endLogical = startLogical + spanBars;
    const zoneStartLogical = Math.max(0, startLogical - 14);
    const zoneEndLogical = startLogical;

    let xStart = exactBarTime !== null ? ts.timeToCoordinate(exactBarTime) : null;
    if (xStart === null) xStart = ts.logicalToCoordinate(startLogical);
    const xEnd = ts.logicalToCoordinate(endLogical);
    const zoneLeft = ts.logicalToCoordinate(zoneStartLogical);
    const zoneRight = ts.logicalToCoordinate(zoneEndLogical);

    if (xStart === null || xEnd === null) return null;
    return {
      xStart,
      xEnd,
      zoneLeft: zoneLeft !== null ? zoneLeft : xStart - 110,
      zoneRight: zoneRight !== null ? zoneRight : xStart,
    };
  }

  // 2D Bounding-Box Label Collision Avoidance Solver
  function rectsOverlap(a, b, gap) {
    return !(
      a.x + a.w + gap <= b.x ||
      b.x + b.w + gap <= a.x ||
      a.y + a.h + gap <= b.y ||
      b.y + b.h + gap <= a.y
    );
  }

  function resolveAndRenderLabels(ctx, candidates, w, h) {
    if (!candidates || candidates.length === 0) return [];
    const sorted = candidates.slice().sort((a, b) => {
      if ((b.priority || 0) !== (a.priority || 0)) return (b.priority || 0) - (a.priority || 0);
      return a.prefY - b.prefY;
    });

    const placed = [];
    const gap = 3;

    for (const item of sorted) {
      if (!item.text) continue;
      ctx.save();
      ctx.font = item.font || '600 10px "JetBrains Mono", monospace';
      const padX = item.padX != null ? item.padX : 6;
      const pillH = item.pillH != null ? item.pillH : 16;
      const textW = Math.ceil(ctx.measureText(item.text).width);
      const pillW = textW + padX * 2;

      const clampX = (vx) => Math.max(4, Math.min(Math.max(4, w - pillW - 4), Math.round(vx)));
      const clampY = (vy) => Math.max(2, Math.min(Math.max(2, h - pillH - 2), Math.round(vy)));

      const baseX = clampX(item.prefX);
      const baseY = clampY(item.prefY);

      let chosen = { x: baseX, y: baseY, w: pillW, h: pillH };
      const stepY = pillH + gap;
      const dxOffsets = [0, 56, -56, 112, -112];
      let foundClean = false;

      for (const dx of dxOffsets) {
        for (let ring = 0; ring <= 14; ring++) {
          const dyList = ring === 0 ? [0] : [ring * stepY, -ring * stepY];
          for (const dy of dyList) {
            const cx = clampX(baseX + dx);
            const cy = clampY(baseY + dy);
            const cand = { x: cx, y: cy, w: pillW, h: pillH };
            let hit = false;
            for (const p of placed) {
              if (rectsOverlap(cand, p, gap)) {
                hit = true;
                break;
              }
            }
            if (!hit) {
              chosen = cand;
              foundClean = true;
              break;
            }
          }
          if (foundClean) break;
        }
        if (foundClean) break;
      }

      placed.push(Object.assign({}, chosen, { text: item.text, id: item.id || '' }));

      // Draw subtle leader line if label was shifted away from its anchor point
      const anchorX = item.anchorX != null ? item.anchorX : baseX;
      const anchorY = item.anchorY != null ? item.anchorY : baseY + pillH / 2;
      const centerChosenY = chosen.y + chosen.h / 2;
      if (Math.abs(chosen.y - baseY) > 6 || Math.abs(chosen.x - baseX) > 12) {
        const targetX = anchorX < chosen.x ? chosen.x : (anchorX > chosen.x + chosen.w ? chosen.x + chosen.w : anchorX);
        ctx.save();
        ctx.strokeStyle = item.borderColor || 'rgba(148, 163, 184, 0.55)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(targetX, centerChosenY);
        ctx.stroke();
        ctx.restore();
      }

      // Draw Pill Badge
      ctx.fillStyle = item.bgColor || 'rgba(11, 14, 20, 0.90)';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(chosen.x, chosen.y, chosen.w, chosen.h, 4);
      } else {
        ctx.rect(chosen.x, chosen.y, chosen.w, chosen.h);
      }
      ctx.fill();

      ctx.strokeStyle = item.borderColor || 'rgba(0, 245, 212, 0.55)';
      ctx.lineWidth = 0.9;
      ctx.stroke();

      ctx.fillStyle = item.textColor || '#E6EDF3';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.text, chosen.x + padX, chosen.y + chosen.h / 2 + 0.5);
      ctx.restore();
    }

    return placed;
  }

  class MultiDrawingPaneRenderer {
    constructor(source) {
      this._source = source;
    }

    draw(target) {
      const items = this._source.getActiveDrawings();
      const series = this._source._series;
      const chart = this._source._chart;
      if (!series || !chart) return;

      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        const w = mediaSize.width;
        const h = mediaSize.height;
        if (w <= 20 || h <= 20) return;

        if (!items || items.length === 0) {
          state.lastRenderedBox = null;
          state.lastZoneLabels = [];
          state.lastPlacedLabels = [];
          return;
        }

        const prec = state.pricePrecision != null ? state.pricePrecision : 2;
        const fmt = (p) => Number(p).toFixed(prec);
        const labelQueue = [];
        const renderedZoneLabels = [];
        let latestSetupBox = null;

        const drawZoneItem = (z, fallbackLeftX) => {
          const topVal = Number(z.top != null ? z.top : (z.price_high != null ? z.price_high : z.high));
          const botVal = Number(z.bottom != null ? z.bottom : (z.price_low != null ? z.price_low : z.low));
          if (!Number.isFinite(topVal) || !Number.isFinite(botVal)) return;
          const yTop = series.priceToCoordinate(topVal);
          const yBot = series.priceToCoordinate(botVal);
          if (yTop === null || yBot === null) return;

          const topY = Math.min(yTop, yBot);
          const botY = Math.max(yTop, yBot);
          if (botY < -20 || topY > h + 20) return;
          const boxH = Math.max(14, botY - topY);

          const kind = String(z.kind || '').toLowerCase();
          const isSupply = kind === 'supply' || kind === 'resistance' || kind === 'bearish' || String(z.color || '').toLowerCase().includes('f43f5e') || String(z.color || '').toLowerCase().includes('ef5350');

          let x1 = z.t1 || z.start_time ? timeOrOffsetToX(chart, z.t1 || z.start_time, z.barOffset1) : fallbackLeftX;
          if (x1 === null || !Number.isFinite(x1)) x1 = 0;
          let x2 = w;
          if (z.extendRight === false && (z.t2 || z.end_time)) {
            const rx = timeOrOffsetToX(chart, z.t2 || z.end_time, z.barOffset2);
            if (rx !== null) x2 = rx;
          }

          const bandLeft = Math.max(0, Math.round(Math.min(x1, x2)));
          const bandRight = Math.min(w, Math.round(Math.max(x1, x2)));
          const bandW = bandRight - bandLeft;
          if (bandW <= 8) return;

          const strokeCol = z.color || (isSupply ? 'rgba(244, 63, 94, 0.52)' : 'rgba(0, 245, 212, 0.52)');
          const fillCol = isSupply ? 'rgba(244, 63, 94, 0.10)' : 'rgba(0, 245, 212, 0.10)';
          const txtCol = isSupply ? '#FDA4AF' : '#5EEAD4';

          ctx.save();
          ctx.fillStyle = fillCol;
          ctx.fillRect(bandLeft, topY, bandW, boxH);

          ctx.strokeStyle = strokeCol;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(bandLeft, topY + 0.5);
          ctx.lineTo(bandRight, topY + 0.5);
          ctx.moveTo(bandLeft, topY + boxH - 0.5);
          ctx.lineTo(bandRight, topY + boxH - 0.5);
          ctx.stroke();
          ctx.restore();

          const pillText = formatZonePill({ label: z.label, top: topVal, bottom: botVal, kind: z.kind }, prec);
          renderedZoneLabels.push(pillText);
          labelQueue.push({
            id: z.id || pillText,
            text: pillText,
            anchorX: bandLeft + 6,
            anchorY: topY + 9,
            prefX: bandLeft + 6,
            prefY: topY + 2,
            textColor: txtCol,
            borderColor: strokeCol,
            bgColor: 'rgba(11, 14, 20, 0.88)',
            priority: 40,
          });
        };

        // Pass 1: Draw all Standalone Zones
        for (const item of items) {
          if (item.type === 'zone') {
            const defLeft = state.candleTimes.length > 0
              ? (timeOrOffsetToX(chart, null, -18) ?? 0)
              : 0;
            drawZoneItem(item, defLeft);
          }
        }

        // Pass 2: Draw Horizontal Price Levels (Support/Resistance, standalone Entry/SL/TP)
        for (const item of items) {
          if (item.type !== 'horizontal') continue;
          const pVal = Number(item.price);
          if (!Number.isFinite(pVal) || pVal <= 0) continue;
          const y = series.priceToCoordinate(pVal);
          if (y === null || y < -20 || y > h + 20) continue;

          let x1 = 0;
          if (item.t1 || item.start_time || item.barOffset != null) {
            const tx = timeOrOffsetToX(chart, item.t1 || item.start_time, item.barOffset);
            if (tx !== null) x1 = Math.max(0, Math.round(tx));
          }
          const x2 = item.extendRight === false && item.t2
            ? Math.min(w, Math.round(timeOrOffsetToX(chart, item.t2) ?? w))
            : w;
          if (x2 - x1 < 6) continue;

          const col = item.color || '#38BDF8';
          ctx.save();
          ctx.strokeStyle = col;
          ctx.lineWidth = Number(item.width) || 1.3;
          ctx.setLineDash(dashForStyle(item.style, [5, 4]));
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();
          ctx.restore();

          const tag = item.label ? `${item.label} ${fmt(pVal)}` : fmt(pVal);
          labelQueue.push({
            id: item.id || tag,
            text: tag,
            anchorX: Math.max(8, x1 + 8),
            anchorY: y,
            prefX: Math.max(8, x1 + 8),
            prefY: y - 8,
            textColor: col,
            borderColor: col,
            bgColor: 'rgba(11, 14, 20, 0.90)',
            priority: 60,
          });
        }

        // Pass 3: Draw Trendlines, Triangle Patterns, Elliott Waves & Projections (type === 'line')
        for (const item of items) {
          if (item.type !== 'line') continue;
          const pts = [];
          if (Array.isArray(item.points) && item.points.length >= 2) {
            for (const pt of item.points) {
              const px = timeOrOffsetToX(chart, pt.time || pt.t, pt.barOffset);
              const py = series.priceToCoordinate(Number(pt.price != null ? pt.price : pt.p));
              if (px !== null && py !== null) {
                pts.push({ x: px, y: py, label: pt.label || '' });
              }
            }
          } else {
            const x1 = timeOrOffsetToX(chart, item.t1, item.barOffset1);
            const y1 = series.priceToCoordinate(Number(item.p1));
            const x2 = timeOrOffsetToX(chart, item.t2, item.barOffset2);
            const y2 = series.priceToCoordinate(Number(item.p2));
            if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
              pts.push({ x: x1, y: y1, label: item.p1Label || '' });
              pts.push({ x: x2, y: y2, label: item.p2Label || '' });
            }
          }
          if (pts.length < 2) continue;

          const col = item.color || '#F59E0B';
          ctx.save();
          ctx.strokeStyle = col;
          ctx.lineWidth = Number(item.width) || 1.8;
          ctx.setLineDash(dashForStyle(item.style, []));
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i].x, pts[i].y);
          }
          // Optional ray extension to right edge
          if (item.extendRight && pts.length === 2) {
            const dx = pts[1].x - pts[0].x;
            const dy = pts[1].y - pts[0].y;
            if (Math.abs(dx) > 0.5 && pts[1].x < w) {
              const slope = dy / dx;
              const extY = pts[1].y + slope * (w - pts[1].x);
              ctx.lineTo(w, extY);
            }
          }
          ctx.stroke();

          // Vertex dots & wave/pattern point labels (e.g., Elliott (1)(2)(3)(4)(5), A-B-C)
          ctx.setLineDash([]);
          for (let i = 0; i < pts.length; i++) {
            const p = pts[i];
            ctx.beginPath();
            ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = col;
            ctx.fill();

            if (p.label) {
              const prevY = i > 0 ? pts[i - 1].y : p.y + 10;
              const isPeak = p.y <= prevY;
              labelQueue.push({
                id: `${item.id || 'ln'}_pt_${i}`,
                text: String(p.label),
                anchorX: p.x,
                anchorY: p.y,
                prefX: p.x - 10,
                prefY: isPeak ? p.y - 22 : p.y + 6,
                padX: 5,
                pillH: 15,
                font: '700 10px "JetBrains Mono", monospace',
                textColor: col,
                borderColor: col,
                bgColor: 'rgba(11, 14, 20, 0.92)',
                priority: 85,
              });
            }
          }

          if (item.label) {
            const midIdx = Math.floor(pts.length / 2);
            const mp = pts[midIdx];
            labelQueue.push({
              id: `${item.id || 'ln'}_title`,
              text: String(item.label),
              anchorX: mp.x,
              anchorY: mp.y,
              prefX: mp.x + 6,
              prefY: mp.y - 18,
              textColor: col,
              borderColor: col,
              bgColor: 'rgba(11, 14, 20, 0.90)',
              priority: 70,
            });
          }
          ctx.restore();
        }

        // Pass 4: Draw Trade Setup Position Boxes (append-only: supports multiple setups e.g. Scalp + Swing)
        for (const setup of items) {
          if (setup.type !== 'setup') continue;
          const bounds = computeSetupBounds(chart, setup);
          if (!bounds) continue;
          const { xStart, xEnd, zoneLeft, zoneRight } = bounds;
          if (xEnd < -40 || xStart > w + 40) continue;

          if (Array.isArray(setup.zones)) {
            for (const z of setup.zones) {
              drawZoneItem(z, zoneLeft);
            }
          }

          const yEntry = series.priceToCoordinate(Number(setup.entry));
          const ySL = series.priceToCoordinate(Number(setup.stop_loss));
          const yTP1 = setup.take_profit_1 ? series.priceToCoordinate(Number(setup.take_profit_1)) : null;
          const tp2Target = Number(setup.take_profit_2 || setup.take_profit_1);
          const yTP2 = series.priceToCoordinate(tp2Target);
          if (yEntry === null || ySL === null || yTP2 === null) continue;

          const boxLeft = Math.round(xStart);
          const boxRight = Math.round(xEnd);
          const boxWidth = Math.max(20, boxRight - boxLeft);
          latestSetupBox = {
            xStart: boxLeft,
            xEnd: boxRight,
            width: boxWidth,
            zoneLeft: Math.round(zoneLeft),
            zoneRight: Math.round(zoneRight),
          };

          const isLong = String(setup.side || 'LONG').toUpperCase() === 'LONG';
          const profitColor = '#10B981';
          const lossColor = '#F43F5E';
          const accent = isLong ? profitColor : lossColor;

          ctx.save();
          // Profit Rectangle
          const pTop = Math.min(yEntry, yTP2);
          const pH = Math.max(4, Math.abs(yTP2 - yEntry));
          const pGrad = ctx.createLinearGradient(0, yEntry, 0, yTP2);
          pGrad.addColorStop(0, 'rgba(16, 185, 129, 0.15)');
          pGrad.addColorStop(1, 'rgba(16, 185, 129, 0.32)');
          ctx.fillStyle = pGrad;
          ctx.fillRect(boxLeft, pTop, boxWidth, pH);
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(boxLeft, pTop, boxWidth, pH);

          // Loss Rectangle
          const lTop = Math.min(yEntry, ySL);
          const lH = Math.max(4, Math.abs(ySL - yEntry));
          const lGrad = ctx.createLinearGradient(0, yEntry, 0, ySL);
          lGrad.addColorStop(0, 'rgba(244, 63, 94, 0.15)');
          lGrad.addColorStop(1, 'rgba(244, 63, 94, 0.34)');
          ctx.fillStyle = lGrad;
          ctx.fillRect(boxLeft, lTop, boxWidth, lH);
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.85)';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(boxLeft, lTop, boxWidth, lH);

          const strokeLine = (y, col, dash) => {
            if (y === null) return;
            ctx.beginPath();
            ctx.setLineDash(dash);
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.4;
            ctx.moveTo(boxLeft, y);
            ctx.lineTo(boxRight, y);
            ctx.stroke();
            ctx.setLineDash([]);
          };

          if (yTP1 !== null && Math.abs(Number(setup.take_profit_1) - tp2Target) > 1e-8) {
            strokeLine(yTP1, '#34D399', [4, 4]);
            labelQueue.push({
              id: `${setup.id}_tp1`,
              text: `TP1 ${fmt(setup.take_profit_1)}`,
              anchorX: boxLeft + 5,
              anchorY: yTP1,
              prefX: boxLeft + 5,
              prefY: yTP1 - 8,
              font: '700 10px "JetBrains Mono", monospace',
              textColor: '#34D399',
              borderColor: '#34D399',
              bgColor: 'rgba(11, 14, 20, 0.92)',
              priority: 75,
            });
          }

          strokeLine(yTP2, profitColor, [6, 3]);
          labelQueue.push({
            id: `${setup.id}_tp2`,
            text: `TP ${fmt(tp2Target)}`,
            anchorX: boxLeft + 5,
            anchorY: yTP2,
            prefX: boxLeft + 5,
            prefY: yTP2 - 8,
            font: '700 10px "JetBrains Mono", monospace',
            textColor: profitColor,
            borderColor: profitColor,
            bgColor: 'rgba(11, 14, 20, 0.92)',
            priority: 80,
          });

          strokeLine(ySL, lossColor, [6, 3]);
          labelQueue.push({
            id: `${setup.id}_sl`,
            text: `SL ${fmt(setup.stop_loss)}`,
            anchorX: boxLeft + 5,
            anchorY: ySL,
            prefX: boxLeft + 5,
            prefY: ySL - 8,
            font: '700 10px "JetBrains Mono", monospace',
            textColor: lossColor,
            borderColor: lossColor,
            bgColor: 'rgba(11, 14, 20, 0.92)',
            priority: 82,
          });

          strokeLine(yEntry, '#00F5D4', []);
          const risk = Math.max(Math.abs(Number(setup.entry) - Number(setup.stop_loss)), 1e-9);
          const rrVal = Number(setup.rr_tp2 || (Math.abs(tp2Target - Number(setup.entry)) / risk)).toFixed(2);
          const tagPrefix = setup.label ? `${setup.label} ` : '';
          labelQueue.push({
            id: `${setup.id}_entry`,
            text: `${tagPrefix}${isLong ? '▲ LONG' : '▼ SHORT'} ${fmt(setup.entry)} • 1:${rrVal}R`,
            anchorX: boxLeft + 5,
            anchorY: yEntry,
            prefX: boxLeft + 5,
            prefY: yEntry - 8,
            font: '700 10px "JetBrains Mono", monospace',
            textColor: '#00F5D4',
            borderColor: '#00F5D4',
            bgColor: 'rgba(11, 14, 20, 0.94)',
            priority: 95,
          });

          ctx.beginPath();
          ctx.arc(boxLeft, yEntry, 4.2, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.shadowColor = accent;
          ctx.shadowBlur = 10;
          ctx.fill();
          ctx.restore();
        }

        state.lastRenderedBox = latestSetupBox;
        state.lastZoneLabels = renderedZoneLabels;
        state.lastPlacedLabels = resolveAndRenderLabels(ctx, labelQueue, w, h);
      });
    }
  }

  class MultiDrawingPaneView {
    constructor(source) {
      this._source = source;
      this._renderer = new MultiDrawingPaneRenderer(source);
    }
    zOrder() {
      return 'top';
    }
    renderer() {
      return this._renderer;
    }
  }

  class MultiDrawingPrimitive {
    constructor() {
      this._chart = null;
      this._series = null;
      this._requestUpdate = null;
      this._paneViews = [new MultiDrawingPaneView(this)];
    }

    attached({ chart, series, requestUpdate }) {
      this._chart = chart;
      this._series = series;
      this._requestUpdate = requestUpdate;
    }

    detached() {
      this._chart = null;
      this._series = null;
      this._requestUpdate = null;
    }

    paneViews() {
      return this._paneViews;
    }

    getActiveDrawings() {
      return getVisibleDrawingsFor(state.currentSym, state.currentTf);
    }

    requestUpdate() {
      if (this._requestUpdate) this._requestUpdate();
    }

    autoscaleInfo() {
      const items = this.getActiveDrawings();
      if (!items || items.length === 0) return null;
      const vals = [];
      for (const it of items) {
        if (it.type === 'setup' || it.type === 'position') {
          vals.push(Number(it.entry), Number(it.stop_loss), Number(it.take_profit_1), Number(it.take_profit_2));
        } else if (it.type === 'horizontal') {
          vals.push(Number(it.price));
        }
      }
      const clean = vals.filter((v) => Number.isFinite(v) && v > 0);
      if (clean.length === 0) return null;
      const minV = Math.min(...clean);
      const maxV = Math.max(...clean);
      const pad = Math.max((maxV - minV) * 0.12, minV * 0.0008);
      return {
        priceRange: {
          minValue: minV - pad,
          maxValue: maxV + pad,
        },
      };
    }
  }

  const state = {
    chart: null,
    candleSeries: null,
    ema20Series: null,
    ema50Series: null,
    primitive: null,
    resizeObserver: null,
    candleTimes: [],
    allCandles: [],
    pricePrecision: 2,
    priceMinMove: 0.01,
    lastRenderedBox: null,
    lastZoneLabels: [],
    lastPlacedLabels: [],
    drawingsByKey: {}, // "<SYMBOL>|<TIMEFRAME>" -> Array<Drawing>
    customSeriesMap: new Map(), // id -> Array<ISeriesApi>
    processedCommandSigs: new Set(),
    rafId: 0,
    currentSym: 'BTCUSDT',
    currentTf: 'M15',
    tfSec: 900,
    lastSeriesKey: '',
    lastCandleTimeSec: 0,
    priceScaleFactor: 1.0,
    loadingOlder: false,
  };

  function loadPersistedDrawings() {
    try {
      const raw = localStorage.getItem(DRAWINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          state.drawingsByKey = parsed;
        }
      }

      // One-time migration from v2 (symbol-only buckets) into v3 (symbol|timeframe buckets)
      const legacyV2 = localStorage.getItem(LEGACY_V2_KEY);
      if (legacyV2) {
        try {
          const v2Obj = JSON.parse(legacyV2);
          if (v2Obj && typeof v2Obj === 'object') {
            for (const [sym, arr] of Object.entries(v2Obj)) {
              if (!Array.isArray(arr)) continue;
              for (const item of arr) {
                const tf = normalizeTimeframe(item && item.timeframe, 'M15');
                const key = `${String(sym).toUpperCase()}|${tf}`;
                if (!Array.isArray(state.drawingsByKey[key])) state.drawingsByKey[key] = [];
                const normItem = Object.assign({}, item, { symbol: String(sym).toUpperCase(), timeframe: tf });
                if (!state.drawingsByKey[key].some((x) => x.id === normItem.id)) {
                  state.drawingsByKey[key].push(normItem);
                }
              }
            }
          }
        } catch (_) {}
        localStorage.removeItem(LEGACY_V2_KEY);
        savePersistedDrawings();
      }

      // Migrate legacy single-setup key once if present
      const legacy = localStorage.getItem(LEGACY_SETUP_KEY);
      if (legacy) {
        try {
          const oldSetup = JSON.parse(legacy);
          if (oldSetup && oldSetup.symbol && Number(oldSetup.entry) > 0) {
            const sym = String(oldSetup.symbol).toUpperCase();
            const tf = normalizeTimeframe(oldSetup.timeframe, 'M15');
            const key = `${sym}|${tf}`;
            if (!Array.isArray(state.drawingsByKey[key])) state.drawingsByKey[key] = [];
            const id = oldSetup.id || `setup_${sym}_${tf}_${normalizeTimeSec(oldSetup.timestamp) || 'init'}`;
            if (!state.drawingsByKey[key].some((x) => x.id === id)) {
              state.drawingsByKey[key].push(Object.assign({}, oldSetup, { type: 'setup', id, symbol: sym, timeframe: tf }));
            }
          }
        } catch (_) {}
        localStorage.removeItem(LEGACY_SETUP_KEY);
        savePersistedDrawings();
      }
    } catch (_) {}
  }

  function savePersistedDrawings() {
    try {
      localStorage.setItem(DRAWINGS_STORAGE_KEY, JSON.stringify(state.drawingsByKey));
    } catch (_) {}
  }

  // Built-in indicator calculators over state.allCandles for `series` commands
  function computeIndicatorData(spec, candles) {
    if (Array.isArray(spec.data) && spec.data.length > 0) {
      const m = new Map();
      for (const d of spec.data) {
        const t = normalizeTimeSec(Array.isArray(d) ? d[0] : d.time);
        const v = Number(Array.isArray(d) ? d[1] : d.value);
        if (t > 0 && Number.isFinite(v)) m.set(t, { time: t, value: v });
      }
      return [{
        color: spec.color || '#F59E0B',
        width: Number(spec.width || spec.lineWidth) || 1.6,
        style: spec.style || 'solid',
        scale: spec.scale || 'right',
        title: spec.label || '',
        points: Array.from(m.values()).sort((a, b) => a.time - b.time),
      }];
    }

    if (!candles || candles.length === 0) return [];
    const ind = String(spec.indicator || '').toUpperCase().trim();
    const period = Math.max(2, parseInt(spec.period || 20, 10) || 20);

    if (ind === 'EMA') {
      const k = 2 / (period + 1);
      let ema = candles[0].close;
      const pts = candles.map((b) => {
        ema = b.close * k + ema * (1 - k);
        return { time: b.time, value: ema };
      });
      return [{
        color: spec.color || '#F59E0B',
        width: Number(spec.width || spec.lineWidth) || 1.6,
        style: spec.style || 'solid',
        scale: 'right',
        title: spec.label || `EMA ${period}`,
        points: pts,
      }];
    }

    if (ind === 'SMA') {
      const pts = [];
      let sum = 0;
      for (let i = 0; i < candles.length; i++) {
        sum += candles[i].close;
        if (i >= period) sum -= candles[i - period].close;
        if (i >= period - 1) pts.push({ time: candles[i].time, value: sum / period });
      }
      return [{
        color: spec.color || '#38BDF8',
        width: Number(spec.width || spec.lineWidth) || 1.6,
        style: spec.style || 'solid',
        scale: 'right',
        title: spec.label || `SMA ${period}`,
        points: pts,
      }];
    }

    if (ind === 'VWAP') {
      let cumPV = 0;
      let cumV = 0;
      const pts = candles.map((b, idx) => {
        if (idx % 96 === 0) { cumPV = 0; cumV = 0; }
        const typ = (b.high + b.low + b.close) / 3;
        const vol = Math.max(1e-6, Number(b.volume) || Math.abs(b.high - b.low) + 1e-4);
        cumPV += typ * vol;
        cumV += vol;
        return { time: b.time, value: cumPV / cumV };
      });
      return [{
        color: spec.color || '#EAB308',
        width: Number(spec.width || spec.lineWidth) || 1.6,
        style: spec.style || 'dashed',
        scale: 'right',
        title: spec.label || 'VWAP',
        points: pts,
      }];
    }

    if (ind === 'BB' || ind === 'BOLLINGER') {
      const mult = Number(spec.stdDev) || 2.0;
      const upper = [];
      const mid = [];
      const lower = [];
      for (let i = period - 1; i < candles.length; i++) {
        let sum = 0;
        for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
        const mean = sum / period;
        let sq = 0;
        for (let j = i - period + 1; j <= i; j++) {
          const d = candles[j].close - mean;
          sq += d * d;
        }
        const sd = Math.sqrt(sq / period);
        const t = candles[i].time;
        mid.push({ time: t, value: mean });
        upper.push({ time: t, value: mean + mult * sd });
        lower.push({ time: t, value: mean - mult * sd });
      }
      const baseCol = spec.color || '#38BDF8';
      return [
        { color: baseCol, width: 1.2, style: 'solid', scale: 'right', title: `${spec.label || 'BB'} Upper`, points: upper },
        { color: baseCol, width: 1.0, style: 'dashed', scale: 'right', title: '', points: mid },
        { color: baseCol, width: 1.2, style: 'solid', scale: 'right', title: `${spec.label || 'BB'} Lower`, points: lower },
      ];
    }

    if (ind === 'RSI') {
      const p = Math.max(2, parseInt(spec.period || 14, 10) || 14);
      if (candles.length <= p) return [];
      let avgGain = 0;
      let avgLoss = 0;
      for (let i = 1; i <= p; i++) {
        const ch = candles[i].close - candles[i - 1].close;
        if (ch > 0) avgGain += ch;
        else avgLoss -= ch;
      }
      avgGain /= p;
      avgLoss /= p;
      const pts = [];
      for (let i = p; i < candles.length; i++) {
        if (i > p) {
          const ch = candles[i].close - candles[i - 1].close;
          avgGain = (avgGain * (p - 1) + (ch > 0 ? ch : 0)) / p;
          avgLoss = (avgLoss * (p - 1) + (ch < 0 ? -ch : 0)) / p;
        }
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        const rsi = 100 - 100 / (1 + rs);
        pts.push({ time: candles[i].time, value: rsi });
      }
      return [{
        color: spec.color || '#A855F7',
        width: Number(spec.width || spec.lineWidth) || 1.6,
        style: spec.style || 'solid',
        scale: 'oscillator',
        title: spec.label || `RSI ${p}`,
        points: pts,
      }];
    }

    return [];
  }

  function removeSeriesInstance(id) {
    if (!state.chart) return;
    const existing = state.customSeriesMap.get(id);
    if (existing) {
      for (const s of existing) {
        try { state.chart.removeSeries(s); } catch (_) {}
      }
      state.customSeriesMap.delete(id);
    }
  }

  function syncActiveSymbolSeries() {
    if (!state.chart || !window.LightweightCharts) return;
    const LWC = window.LightweightCharts;
    const activeItems = getVisibleDrawingsFor(state.currentSym, state.currentTf).filter((x) => x.type === 'series');
    const activeIds = new Set(activeItems.map((x) => x.id));

    // Remove series belonging to other symbols/timeframes or removed ids
    for (const [id] of state.customSeriesMap.entries()) {
      if (!activeIds.has(id)) {
        removeSeriesInstance(id);
      }
    }

    const priceFormat = {
      type: 'price',
      precision: state.pricePrecision || 2,
      minMove: state.priceMinMove || 0.01,
    };

    for (const spec of activeItems) {
      removeSeriesInstance(spec.id);
      const lines = computeIndicatorData(spec, state.allCandles);
      if (lines.length === 0) continue;

      const created = [];
      for (const ln of lines) {
        const isOsc = ln.scale === 'oscillator';
        const seriesOpts = {
          color: ln.color,
          lineWidth: ln.width,
          lineStyle: lwcLineStyle(ln.style),
          priceScaleId: isOsc ? 'oscillator' : 'right',
          priceLineVisible: false,
          lastValueVisible: Boolean(ln.title),
          title: ln.title || '',
          crosshairMarkerVisible: false,
          priceFormat: isOsc ? { type: 'price', precision: 1, minMove: 0.1 } : priceFormat,
        };
        const s = state.chart.addSeries(LWC.LineSeries, seriesOpts);
        if (isOsc) {
          state.chart.priceScale('oscillator').applyOptions({
            scaleMargins: { top: 0.76, bottom: 0.03 },
            borderVisible: false,
          });
        }
        s.setData(ln.points);
        created.push(s);
      }
      state.customSeriesMap.set(spec.id, created);
    }
  }

  function normalizeCommandObject(raw, fallbackSym, fallbackTf) {
    if (!raw || typeof raw !== 'object') return null;
    const sym = String(raw.symbol || fallbackSym || state.currentSym || 'BTCUSDT').toUpperCase().trim();
    const hasExplicitTf = raw.timeframe != null && String(raw.timeframe).trim() !== '';
    const tf = normalizeTimeframe(raw.timeframe, fallbackTf || state.currentTf || 'M15');
    let type = String(raw.type || raw.action || '').toLowerCase().trim();
    if (type === 'position') type = 'setup';

    if (!type) {
      if (raw.cleared === true) {
        type = 'clear';
      } else if (raw.entry != null && raw.stop_loss != null) {
        type = 'setup';
      } else if (raw.points || (raw.p1 != null && raw.p2 != null)) {
        type = 'line';
      } else if (raw.top != null || raw.price_high != null) {
        type = 'zone';
      } else if (raw.price != null) {
        type = 'horizontal';
      } else if (raw.indicator || Array.isArray(raw.data)) {
        type = 'series';
      }
    }
    if (!type) return null;

    if (type === 'clear' || type === 'remove') {
      return {
        type,
        id: raw.id ? String(raw.id) : '',
        symbol: raw.symbol ? sym : (fallbackSym ? String(fallbackSym).toUpperCase() : sym),
        timeframe: hasExplicitTf ? tf : '',
        clearAll: raw.symbol === '*',
        timestamp: normalizeTimeSec(raw.timestamp),
      };
    }

    if (type === 'setup') {
      const entry = Number(raw.entry);
      const sl = Number(raw.stop_loss);
      if (!Number.isFinite(entry) || !Number.isFinite(sl) || entry <= 0) return null;
      const tp1 = Number(raw.take_profit_1 != null ? raw.take_profit_1 : entry);
      const tp2 = Number(raw.take_profit_2 != null ? raw.take_profit_2 : tp1);
      const ts = normalizeTimeSec(raw.timestamp);
      const detId = raw.id
        ? String(raw.id)
        : `setup_${sym}_${tf}_${String(raw.side || 'LONG').toUpperCase()}_${Math.round(entry * 10000)}_${ts || 0}`;
      return Object.assign({}, raw, {
        type: 'setup',
        id: detId,
        symbol: sym,
        timeframe: tf,
        entry,
        stop_loss: sl,
        take_profit_1: tp1,
        take_profit_2: tp2,
        timestamp: ts,
      });
    }

    const fallbackId = `${type}_${sym}_${tf}_${raw.label || raw.indicator || raw.price || raw.top || raw.p1 || 'item'}`
      .replace(/\s+/g, '_');
    const id = raw.id ? String(raw.id) : fallbackId;
    return Object.assign({}, raw, { type, id, symbol: sym, timeframe: tf });
  }

  function applySingleNormalizedCommand(cmd) {
    if (!cmd) return null;
    const sym = cmd.symbol || (state.currentSym || 'BTCUSDT').toUpperCase();
    const tf = cmd.timeframe || normalizeTimeframe(state.currentTf, 'M15');

    if (cmd.type === 'clear') {
      const scopeKey = cmd.clearAll ? '*' : (cmd.timeframe ? `${sym}|${cmd.timeframe}` : `${sym}|*`);
      const clearSig = `clear|${scopeKey}|${cmd.id || cmd.timestamp || 'manual'}`;
      if (cmd.timestamp && state.processedCommandSigs.has(clearSig)) return null;
      state.processedCommandSigs.add(clearSig);

      if (cmd.clearAll) {
        state.drawingsByKey = {};
        for (const [sid] of state.customSeriesMap.entries()) removeSeriesInstance(sid);
      } else if (cmd.timeframe) {
        const key = `${sym}|${cmd.timeframe}`;
        for (const it of (state.drawingsByKey[key] || [])) {
          if (it.type === 'series') removeSeriesInstance(it.id);
        }
        state.drawingsByKey[key] = [];
      } else {
        for (const key of Object.keys(state.drawingsByKey)) {
          if (key.startsWith(`${sym}|`)) {
            for (const it of (state.drawingsByKey[key] || [])) {
              if (it.type === 'series') removeSeriesInstance(it.id);
            }
            state.drawingsByKey[key] = [];
          }
        }
      }
      return sym;
    }

    if (cmd.type === 'remove') {
      if (!cmd.id) return null;
      for (const key of Object.keys(state.drawingsByKey)) {
        const matchesSym = !cmd.symbol || key.startsWith(`${sym}|`);
        const matchesTf = !cmd.timeframe || key === `${sym}|${cmd.timeframe}`;
        if (matchesSym && matchesTf && Array.isArray(state.drawingsByKey[key])) {
          state.drawingsByKey[key] = state.drawingsByKey[key].filter((x) => x.id !== cmd.id);
        }
      }
      removeSeriesInstance(cmd.id);
      return sym;
    }

    // APPEND-ONLY MERGE scoped by `symbol|timeframe`: never touches drawings on other timeframes!
    const key = `${sym}|${tf}`;
    if (!Array.isArray(state.drawingsByKey[key])) {
      state.drawingsByKey[key] = [];
    }
    const bucket = state.drawingsByKey[key];
    const existingIdx = bucket.findIndex((x) => x.id === cmd.id);
    if (existingIdx >= 0) {
      bucket[existingIdx] = cmd;
    } else {
      bucket.push(cmd);
    }
    return sym;
  }

  async function loadOlderHistory() {
    if (state.loadingOlder || !state.allCandles || state.allCandles.length === 0) return;
    const sym = state.currentSym || 'BTCUSDT';
    if (!sym.endsWith('USDT')) return;

    state.loadingOlder = true;
    try {
      const earliestSec = state.allCandles[0].time;
      const endMs = earliestSec * 1000 - 1;
      const interval = timeframeToBinanceInterval(state.currentTf);
      const url = `https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=500&endTime=${endMs}`;
      const resp = await fetch(url);
      if (!resp.ok) return;
      const rows = await resp.json();
      if (!Array.isArray(rows) || rows.length === 0) return;

      const scale = state.priceScaleFactor || 1.0;
      const older = [];
      for (const r of rows) {
        if (Array.isArray(r) && r.length >= 5) {
          const tSec = normalizeTimeSec(r[0]);
          const o = Number(r[1]) * scale;
          const h = Number(r[2]) * scale;
          const l = Number(r[3]) * scale;
          const c = Number(r[4]) * scale;
          if (tSec > 0 && tSec < earliestSec && o > 0 && c > 0) {
            older.push({ time: tSec, open: o, high: h, low: l, close: c });
          }
        }
      }
      if (older.length === 0) return;

      const merged = older.concat(state.allCandles);
      state.allCandles = merged;
      state.candleTimes = merged.map((b) => b.time);
      state.candleSeries.setData(merged);

      const calcEma = (period) => {
        const k = 2 / (period + 1);
        let ema = merged[0].close;
        return merged.map((b) => {
          ema = b.close * k + ema * (1 - k);
          return { time: b.time, value: ema };
        });
      };
      state.ema20Series.setData(calcEma(20));
      state.ema50Series.setData(calcEma(50));
      syncActiveSymbolSeries();
    } catch (_) {
    } finally {
      state.loadingOlder = false;
    }
  }

  window.AIChartBridge = {
    initChart(containerId) {
      const el = document.getElementById(containerId);
      if (!el || !window.LightweightCharts) return false;

      loadPersistedDrawings();

      if (state.chart) {
        if (state.resizeObserver) state.resizeObserver.disconnect();
        state.customSeriesMap.clear();
        state.chart.remove();
        state.chart = null;
      }

      const LWC = window.LightweightCharts;
      const chart = LWC.createChart(el, {
        autoSize: true,
        layout: {
          background: { type: 'solid', color: '#0B0E14' },
          textColor: '#94A3B8',
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: 11,
          attributionLogo: false,
        },
        grid: {
          vertLines: { color: 'rgba(139, 92, 246, 0.07)' },
          horzLines: { color: 'rgba(139, 92, 246, 0.07)' },
        },
        crosshair: {
          mode: 0,
          vertLine: { color: 'rgba(0, 245, 212, 0.45)', labelBackgroundColor: '#131822' },
          horzLine: { color: 'rgba(0, 245, 212, 0.45)', labelBackgroundColor: '#131822' },
        },
        rightPriceScale: {
          borderColor: 'rgba(139, 92, 246, 0.22)',
          scaleMargins: { top: 0.08, bottom: 0.08 },
        },
        timeScale: {
          borderColor: 'rgba(139, 92, 246, 0.22)',
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 6,
          barSpacing: 8,
          minBarSpacing: 3,
        },
      });

      const candleSeries = chart.addSeries(LWC.CandlestickSeries, {
        upColor: '#10B981',
        downColor: '#F43F5E',
        borderUpColor: '#10B981',
        borderDownColor: '#F43F5E',
        wickUpColor: '#10B981',
        wickDownColor: '#F43F5E',
      });

      const ema20Series = chart.addSeries(LWC.LineSeries, {
        color: '#00F5D4',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });

      const ema50Series = chart.addSeries(LWC.LineSeries, {
        color: '#8B5CF6',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });

      const primitive = new MultiDrawingPrimitive();
      candleSeries.attachPrimitive(primitive);

      const scheduleRedraw = () => {
        if (state.rafId) return;
        state.rafId = requestAnimationFrame(() => {
          state.rafId = 0;
          if (state.primitive) state.primitive.requestUpdate();
        });
      };

      chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        scheduleRedraw();
        if (range && range.from < 8 && !state.loadingOlder && state.allCandles && state.allCandles.length >= 100) {
          loadOlderHistory();
        }
      });
      chart.timeScale().subscribeSizeChange(scheduleRedraw);

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver((entries) => {
          for (const entry of entries) {
            const w = Math.floor(entry.contentRect.width);
            const h = Math.floor(entry.contentRect.height);
            if (w > 20 && h > 20 && state.chart) {
              state.chart.applyOptions({ width: w, height: h });
              scheduleRedraw();
            }
          }
        });
        ro.observe(el);
        state.resizeObserver = ro;
      }

      if (typeof window !== 'undefined') {
        window.addEventListener('resize', scheduleRedraw);
      }

      state.chart = chart;
      state.candleSeries = candleSeries;
      state.ema20Series = ema20Series;
      state.ema50Series = ema50Series;
      state.primitive = primitive;
      state.lastSeriesKey = '';
      state.lastCandleTimeSec = 0;
      state.candleTimes = [];
      state.allCandles = [];
      state.currentSym = 'BTCUSDT';
      state.currentTf = 'M15';
      state.priceScaleFactor = 1.0;
      state.loadingOlder = false;
      state.pricePrecision = 2;
      state.priceMinMove = 0.01;
      state.lastRenderedBox = null;
      state.tfSec = 900;
      return true;
    },

    setMarketData(jsonStr) {
      if (!state.candleSeries) return;
      try {
        const data = JSON.parse(jsonStr);
        const sym = (data.symbol || 'BTCUSDT').toUpperCase();
        const tf = (data.timeframe || 'M15').toUpperCase();
        const seriesKey = sym + '|' + tf;
        const isNewSeries = state.lastSeriesKey !== seriesKey;
        state.tfSec = timeframeToSec(tf);
        state.currentSym = sym;
        state.currentTf = tf;
        state.priceScaleFactor = typeof data.price_scale_factor === 'number' && data.price_scale_factor > 0
          ? data.price_scale_factor
          : 1.0;
        state.loadingOlder = false;

        const candleMap = new Map();
        if (Array.isArray(data.candles)) {
          for (const c of data.candles) {
            const tSec = normalizeTimeSec(c.time);
            if (tSec > 0 && Number.isFinite(c.open) && Number.isFinite(c.close)) {
              candleMap.set(tSec, {
                time: tSec,
                open: Number(c.open),
                high: Number(c.high),
                low: Number(c.low),
                close: Number(c.close),
                volume: Number(c.volume || 0),
              });
            }
          }
        }
        const normalizedCandles = Array.from(candleMap.values()).sort((a, b) => a.time - b.time);

        let precision = 2;
        let minMove = 0.01;
        if (data.price_format && typeof data.price_format.precision === 'number' && typeof data.price_format.minMove === 'number') {
          precision = data.price_format.precision;
          minMove = data.price_format.minMove;
        } else {
          const forex5 = ['EURUSD', 'GBPUSD', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD'];
          const jpy3 = ['USDJPY', 'GBPJPY', 'EURJPY'];
          if (forex5.includes(sym)) {
            precision = 5;
            minMove = 0.00001;
          } else if (jpy3.includes(sym)) {
            precision = 3;
            minMove = 0.001;
          } else if (normalizedCandles.length > 0) {
            const ref = Math.abs(normalizedCandles[normalizedCandles.length - 1].close || 0);
            if (ref > 0 && ref < 0.0001) { precision = 8; minMove = 0.00000001; }
            else if (ref > 0 && ref < 0.001) { precision = 7; minMove = 0.0000001; }
            else if (ref > 0 && ref < 0.01) { precision = 6; minMove = 0.000001; }
            else if (ref > 0 && ref < 0.1) { precision = 5; minMove = 0.00001; }
            else if (ref > 0 && ref < 10) { precision = 4; minMove = 0.0001; }
          }
        }

        state.pricePrecision = precision;
        state.priceMinMove = minMove;

        if (normalizedCandles.length > 0) {
          state.allCandles = normalizedCandles;
          state.candleTimes = normalizedCandles.map((c) => c.time);
          state.lastCandleTimeSec = normalizedCandles[normalizedCandles.length - 1].time;
        }

        // Append-only: if server payload includes an active_setup for this symbol, merge it without clearing existing drawings
        if (data.active_setup && (data.active_setup.symbol || '').toUpperCase() === sym) {
          const cmd = normalizeCommandObject(data.active_setup, sym, tf);
          if (cmd) {
            applySingleNormalizedCommand(cmd);
            savePersistedDrawings();
          }
        }

        const priceFormat = { type: 'price', precision, minMove };
        state.candleSeries.applyOptions({ priceFormat });
        state.ema20Series.applyOptions({ priceFormat });
        state.ema50Series.applyOptions({ priceFormat });

        if (normalizedCandles.length > 0) {
          state.candleSeries.setData(normalizedCandles);
        }
        if (data.structure) {
          if (Array.isArray(data.structure.ema_20_series)) {
            const m20 = new Map();
            for (const [t, value] of data.structure.ema_20_series) {
              const tSec = normalizeTimeSec(t);
              if (tSec > 0 && Number.isFinite(value)) m20.set(tSec, { time: tSec, value: Number(value) });
            }
            state.ema20Series.setData(Array.from(m20.values()).sort((a, b) => a.time - b.time));
          }
          if (Array.isArray(data.structure.ema_50_series)) {
            const m50 = new Map();
            for (const [t, value] of data.structure.ema_50_series) {
              const tSec = normalizeTimeSec(t);
              if (tSec > 0 && Number.isFinite(value)) m50.set(tSec, { time: tSec, value: Number(value) });
            }
            state.ema50Series.setData(Array.from(m50.values()).sort((a, b) => a.time - b.time));
          }
        }

        // Sync custom `series` indicators for current symbol & redraw append-only primitive
        syncActiveSymbolSeries();
        if (state.primitive) state.primitive.requestUpdate();

        if (state.chart && isNewSeries) {
          state.lastSeriesKey = seriesKey;
          state.chart.priceScale('right').applyOptions({ autoScale: true });
          state.chart.timeScale().applyOptions({
            rightOffset: 14,
            barSpacing: 8,
            minBarSpacing: 3,
          });
          const total = normalizedCandles.length;
          if (total > 0) {
            state.chart.timeScale().setVisibleLogicalRange({
              from: Math.max(0, total - 68),
              to: total + 14,
            });
          } else {
            state.chart.timeScale().fitContent();
          }
        }
      } catch (e) {
        console.error('setMarketData error:', e);
      }
    },

    updateLiveCandle(jsonStr) {
      if (!state.candleSeries || state.lastCandleTimeSec <= 0) return;
      try {
        const c = JSON.parse(jsonStr);
        let tSec = normalizeTimeSec(c.time);
        const step = state.tfSec || 900;
        if (tSec <= 0) {
          tSec = state.lastCandleTimeSec;
        } else {
          tSec = Math.floor(tSec / step) * step;
          if (tSec < state.lastCandleTimeSec) {
            tSec = state.lastCandleTimeSec;
          } else if (tSec > state.lastCandleTimeSec + step) {
            tSec = state.lastCandleTimeSec + step;
          }
        }
        const scale = state.priceScaleFactor || 1.0;
        let open = Number(c.open) * scale;
        let high = Number(c.high) * scale;
        let low = Number(c.low) * scale;
        const close = Number(c.close) * scale;
        if (!Number.isFinite(open) || !Number.isFinite(close) || open <= 0 || close <= 0) return;

        const prev = state.allCandles.length > 0 ? state.allCandles[state.allCandles.length - 1] : null;
        if (prev && prev.close > 0) {
          const pctDiff = Math.abs(close - prev.close) / prev.close;
          if (pctDiff > 0.0035) {
            return;
          }
        }

        if (tSec === state.lastCandleTimeSec && prev) {
          open = prev.open;
          high = Math.max(prev.high, high, close);
          low = Math.min(prev.low, low, close);
        }

        const bar = { time: tSec, open, high, low, close };
        state.candleSeries.update(bar);
        if (tSec > state.lastCandleTimeSec) {
          state.candleTimes.push(tSec);
          state.allCandles.push(bar);
        } else if (state.allCandles.length > 0) {
          state.allCandles[state.allCandles.length - 1] = bar;
        }
        state.lastCandleTimeSec = tSec;

        if (state.primitive && typeof state.primitive.requestUpdate === 'function') {
          state.primitive.requestUpdate();
        }
      } catch (e) {
        console.error('updateLiveCandle error:', e);
      }
    },

    // Unified Append-Only Draw Command Dispatcher (scoped by symbol + timeframe; supports line, zone, horizontal, series, position/setup, remove, clear)
    applyDrawCommands(input) {
      try {
        const parsed = typeof input === 'string' ? JSON.parse(input) : input;
        if (!parsed) return '';

        const fallbackSym = parsed.symbol ? String(parsed.symbol).toUpperCase() : state.currentSym;
        const fallbackTf = parsed.timeframe ? normalizeTimeframe(parsed.timeframe, state.currentTf) : state.currentTf;
        let rawList = [];
        if (Array.isArray(parsed)) {
          rawList = parsed;
        } else if (Array.isArray(parsed.commands)) {
          rawList = parsed.commands;
        } else if (Array.isArray(parsed.drawings)) {
          rawList = parsed.drawings;
        } else if (parsed.setup && typeof parsed.setup === 'object') {
          rawList = [parsed.setup];
        } else {
          rawList = [parsed];
        }

        let lastTargetSym = '';
        let touchedSeries = false;
        for (const item of rawList) {
          const cmd = normalizeCommandObject(item, fallbackSym, fallbackTf);
          if (!cmd) continue;
          if (cmd.type === 'series' || cmd.type === 'remove' || cmd.type === 'clear') {
            touchedSeries = true;
          }
          const targetSym = applySingleNormalizedCommand(cmd);
          if (targetSym && cmd.type !== 'remove' && cmd.type !== 'clear') {
            lastTargetSym = targetSym;
          }
        }

        savePersistedDrawings();
        if (touchedSeries) {
          syncActiveSymbolSeries();
        }
        if (state.primitive) {
          state.primitive.requestUpdate();
        }
        if (state.chart) {
          state.chart.priceScale('right').applyOptions({ autoScale: true });
        }
        return lastTargetSym;
      } catch (e) {
        console.error('applyDrawCommands error:', e);
        return '';
      }
    },

    // Backwards-compatible alias — strictly APPEND-ONLY (never wipes previous drawings)
    drawSetup(jsonStr) {
      return this.applyDrawCommands(jsonStr);
    },

    removeDrawing(id, symbol, timeframe) {
      const cmd = { type: 'remove', id, symbol: symbol || state.currentSym };
      if (timeframe) cmd.timeframe = normalizeTimeframe(timeframe, state.currentTf);
      return this.applyDrawCommands(cmd);
    },

    clearDrawings(symbol, timeframe) {
      const cmd = { type: 'clear', symbol: symbol || state.currentSym };
      if (timeframe) cmd.timeframe = normalizeTimeframe(timeframe, state.currentTf);
      return this.applyDrawCommands(cmd);
    },

    // Returns visible drawings for (symbol, timeframe || currentTf) including timeframe: "ALL"
    getDrawings(symbol, timeframe) {
      const sym = String(symbol || state.currentSym || 'BTCUSDT').toUpperCase();
      const tf = timeframe ? normalizeTimeframe(timeframe, state.currentTf) : state.currentTf;
      return getVisibleDrawingsFor(sym, tf);
    },

    getCandleCount() {
      return (state.allCandles && state.allCandles.length) || 0;
    },

    getZoneLabels() {
      return Array.isArray(state.lastZoneLabels) ? state.lastZoneLabels : [];
    },

    getPlacedLabels() {
      return Array.isArray(state.lastPlacedLabels) ? state.lastPlacedLabels : [];
    },

    getSetupScreenBox() {
      if (state.primitive && state.chart) {
        const setups = state.primitive.getActiveDrawings().filter((x) => x.type === 'setup');
        if (setups.length > 0) {
          const b = computeSetupBounds(state.chart, setups[setups.length - 1]);
          if (b) {
            return {
              xStart: Math.round(b.xStart),
              xEnd: Math.round(b.xEnd),
              width: Math.round(b.xEnd - b.xStart),
              zoneLeft: Math.round(b.zoneLeft),
              zoneRight: Math.round(b.zoneRight),
            };
          }
        }
      }
      return state.lastRenderedBox;
    },

    showAgentTab(promptText) {
      if (window.AndroidBridge && typeof window.AndroidBridge.showAgentTab === 'function') {
        try {
          window.AndroidBridge.showAgentTab(promptText || '');
          return true;
        } catch (e) {
          console.error('AndroidBridge.showAgentTab error:', e);
        }
      }
      return false;
    },

    showChartTab() {
      if (window.AndroidBridge && typeof window.AndroidBridge.showChartTab === 'function') {
        try {
          window.AndroidBridge.showChartTab();
          return true;
        } catch (e) {
          console.error('AndroidBridge.showChartTab error:', e);
        }
      }
      return false;
    },

    isAndroidNative() {
      return !!(window.AndroidBridge && typeof window.AndroidBridge.showAgentTab === 'function');
    },

    focusElement(id) {
      setTimeout(() => {
        const el = document.getElementById(id);
        if (el && typeof el.focus === 'function') {
          el.focus();
        }
      }, 40);
    },
  };
})();
