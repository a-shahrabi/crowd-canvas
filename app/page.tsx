'use client';
import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { supabase } from '@/lib/supabase';

const SIZE = 32;
const COLORS = ['#000000','#ffffff','#e63946','#f4a261','#ffd60a','#2a9d8f',
  '#06d6a0','#118ab2','#3a86ff','#8338ec','#ff006e','#8d6e63'];
const PROMPTS = ['the CN Tower 🗼','a raccoon 🦝','a streetcar 🚋','a maple leaf 🍁',
  'a snowman ⛄','the Toronto skyline 🌆','a pizza slice 🍕','a heart ❤️','a smiley face 🙂','a rocket 🚀','the Supabase logo ⚡'];
const ROUND_MS = 90_000;
const ERASER = '#1f1f1f';
type Pixel = { x: number; y: number; color: string };
type Board = Record<string, string>;

export default function Home() {
  const [pixels, setPixels] = useState<Board>({});
  const [replay, setReplay] = useState<Board | null>(null);
  const [color, setColor] = useState(COLORS[2]);
  const [online, setOnline] = useState(1);
  const [url, setUrl] = useState('');
  const [now, setNow] = useState(0);
  const drawing = useRef(false);
  const last = useRef('');
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [strokes, setStrokes] = useState(0);
  const [customPrompt, setCustomPrompt] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    setUrl(window.location.origin);
    setIsHost(new URLSearchParams(window.location.search).has('host'));
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);

    supabase.from('pixels').select('x,y,color').then(({ data }) => {
      const map: Board = {};
      (data ?? []).forEach((p: Pixel) => { map[`${p.x},${p.y}`] = p.color; });
      setPixels(map);
    });

    supabase.from('pixel_events').select('*', { count: 'exact', head: true }).neq('color', ERASER)
      .then(({ count }) => setStrokes(count ?? 0));

    const me = Math.random().toString(36).slice(2);
    const channel = supabase.channel('canvas', { config: { presence: { key: me } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pixels' }, (payload) => {
        const p = payload.new as Pixel;
        if (p && 'x' in p) {
          setPixels(prev => ({ ...prev, [`${p.x},${p.y}`]: p.color }));
          if (p.color !== ERASER) setStrokes(n => n + 1);
        }
      })
      .on('broadcast', { event: 'prompt' }, ({ payload }) => setCustomPrompt(payload?.text || null))
      .on('broadcast', { event: 'clear' }, () => { setPixels({}); setStrokes(0); })
      .on('presence', { event: 'sync' }, () =>
        setOnline(Object.keys(channel.presenceState()).length))
      .subscribe((status) => { if (status === 'SUBSCRIBED') channel.track({}); });

    channelRef.current = channel;
    return () => { clearInterval(t); supabase.removeChannel(channel); };
  }, []);

  // host re-sends the live prompt every 3s so late joiners get it too
  useEffect(() => {
    if (!isHost) return;
    const send = () => channelRef.current?.send({ type: 'broadcast', event: 'prompt', payload: { text: customPrompt ?? '' } });
    send();
    const i = setInterval(send, 3000);
    return () => clearInterval(i);
  }, [isHost, customPrompt]);

  const round = Math.floor(now / ROUND_MS);
  const prompt = customPrompt ?? PROMPTS[round % PROMPTS.length];
  const secsLeft = Math.ceil((ROUND_MS - (now % ROUND_MS)) / 1000);

  const paint = (x: number, y: number) => {
    const k = `${x},${y}`;
    if (last.current === k) return;
    last.current = k;
    setPixels(prev => ({ ...prev, [k]: color }));
    supabase.from('pixels').upsert({ x, y, color, updated_at: new Date().toISOString() }).then();
  };

  const paintAt = (e: React.PointerEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    if (!el?.dataset.x) return;
    paint(Number(el.dataset.x), Number(el.dataset.y));
  };

  const playTimelapse = async () => {
    const events: Pixel[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await supabase.from('pixel_events')
        .select('x,y,color').order('id').range(from, from + 999);
      if (!data?.length) break;
      events.push(...data);
      if (data.length < 1000) break;
    }
    if (!events.length) return;
    const board: Board = {};
    setReplay({});
    const duration = 8000, start = performance.now();
    let i = 0;
    const step = (t: number) => {
      const target = Math.min(events.length, Math.floor(((t - start) / duration) * events.length));
      for (; i < target; i++) board[`${events[i].x},${events[i].y}`] = events[i].color;
      setReplay({ ...board });
      if (i < events.length) requestAnimationFrame(step);
      else setTimeout(() => setReplay(null), 2500);
    };
    requestAnimationFrame(step);
  };

  const clearCanvas = async () => {
    if (!confirm('Clear the whole canvas for everyone?')) return;
    const { error } = await supabase.rpc('clear_canvas');
    if (error) { alert(error.message); return; }
    setPixels({});
    setStrokes(0);
    channelRef.current?.send({ type: 'broadcast', event: 'clear', payload: {} });
  };

  const shown = replay ?? pixels;

  return (
    <main className="min-h-screen bg-neutral-950 text-white flex flex-col md:flex-row items-center justify-center gap-10 p-4 select-none">
      <div className="flex flex-col items-center gap-4">
        <div className="flex items-baseline gap-3">
          <h1 className="text-3xl font-bold">Crowd Canvas</h1>
          <span className="text-sm text-emerald-400">● {online} drawing now</span>
        </div>

        <div className="text-center">
          <div className="text-neutral-400 text-sm uppercase tracking-widest">Together, draw</div>
          <div className="text-2xl font-bold text-yellow-300">{prompt}</div>
          {customPrompt
            ? <div className="text-[#3ECF8E] text-sm">● live prompt from the host</div>
            : <div className="text-neutral-500 text-sm">next prompt in {now ? secsLeft : '…'}s</div>}
        </div>

        <div className={`grid rounded-lg overflow-hidden touch-none ${replay ? 'ring-4 ring-[#3ECF8E]' : ''}`}
          style={{ gridTemplateColumns: `repeat(${SIZE}, 1fr)`, width: 'min(92vw, 62vh)', aspectRatio: '1' }}
          onPointerDown={(e) => { if (replay) return; drawing.current = true; last.current = ''; paintAt(e); }}
          onPointerMove={(e) => { if (drawing.current) paintAt(e); }}
          onPointerUp={() => { drawing.current = false; }}
          onPointerLeave={() => { drawing.current = false; }}
          onPointerCancel={() => { drawing.current = false; }}>
          {Array.from({ length: SIZE * SIZE }, (_, i) => {
            const x = i % SIZE, y = Math.floor(i / SIZE);
            return (
              <div key={i} data-x={x} data-y={y}
                className="border-[0.5px] border-black/30 hover:opacity-70"
                style={{ background: shown[`${x},${y}`] ?? '#1f1f1f' }} />
            );
          })}
        </div>

        <div className="flex flex-wrap justify-center gap-2 max-w-sm">
          {COLORS.map(c => (
            <button key={c} onClick={() => setColor(c)} aria-label={c}
              className={`w-9 h-9 rounded-full border-2 transition ${color === c ? 'border-white scale-110' : 'border-transparent'}`}
              style={{ background: c }} />
          ))}
          <button onClick={() => setColor(ERASER)} aria-label="Eraser" title="Eraser"
            className={`w-9 h-9 rounded-full border-2 bg-neutral-800 text-lg transition ${color === ERASER ? 'border-white scale-110' : 'border-transparent'}`}>
            🧽
          </button>
        </div>
      </div>

      <div className="hidden md:flex flex-col items-center gap-4">
        {url && <div className="bg-white p-3 rounded-xl"><QRCodeSVG value={url} size={240} /></div>}
        <p className="text-neutral-400 text-lg">Scan to draw with everyone</p>
        <button onClick={playTimelapse} disabled={!!replay}
          className="mt-2 px-5 py-3 rounded-xl bg-[#3ECF8E] hover:bg-[#34b27b] text-black disabled:opacity-50 font-semibold text-lg">
          {replay ? '▶ Replaying…' : '▶ Play timelapse'}
        </button>
        <div className="mt-4 w-72 rounded-xl border border-[#3ECF8E]/40 bg-[#3ECF8E]/5 p-4 text-center">
          <div className="text-xs uppercase tracking-widest text-neutral-400">Powered by</div>
          <div className="text-xl font-bold text-[#3ECF8E]">⚡ Supabase</div>
          <div className="mt-2 text-3xl font-bold tabular-nums">{strokes.toLocaleString()}</div>
          <div className="text-sm text-neutral-400">strokes synced live via Postgres</div>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5 text-xs">
            {['Realtime', 'Presence', 'Broadcast', 'Postgres', 'Triggers', 'RLS'].map(f => (
              <span key={f} className="rounded-full bg-neutral-800 px-2.5 py-1 text-neutral-300">{f}</span>
            ))}
          </div>
        </div>
        {isHost && (
          <form className="flex w-72 gap-2" onSubmit={(e) => { e.preventDefault(); setCustomPrompt(draft.trim() || null); }}>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Live prompt, e.g. the Supabase logo ⚡"
              className="flex-1 min-w-0 rounded-lg bg-neutral-800 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#3ECF8E]" />
            <button className="rounded-lg bg-[#3ECF8E] px-3 text-sm font-semibold text-black">Set</button>
            {customPrompt && (
              <button type="button" onClick={() => { setCustomPrompt(null); setDraft(''); }}
                className="rounded-lg bg-neutral-800 px-3 text-sm">Auto</button>
            )}
          </form>
        )}
        {isHost && (
          <button onClick={clearCanvas}
            className="w-72 px-5 py-3 rounded-xl bg-red-600 hover:bg-red-500 active:scale-95 transition text-white font-bold text-lg shadow-lg shadow-red-900/50">
            🗑 Clear canvas
          </button>
        )}
      </div>
    </main>
  );
}
