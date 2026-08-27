import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, uid, type PanoHotspot, type PanoScene } from "../db";
import { DEFAULT_FOV, rad } from "../logic/pano";
import { DEMO_PRESETS, makeDemoPanorama, prepareImage, ratioHint } from "../logic/panoImport";
import PanoViewer from "../components/PanoViewer";

function titleFromFile(name: string): string {
  const base = name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  if (!base) return "Панорама";
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function sizeMb(scenes: PanoScene[]): string {
  const bytes = scenes.reduce((s, x) => s + (x.image.size ?? 0) + (x.thumb.size ?? 0), 0);
  return (bytes / 1024 / 1024).toFixed(1);
}

export default function Tour() {
  const scenes = useLiveQuery(() => db.panoScenes.orderBy("order").toArray(), []);
  const list = useMemo(() => scenes ?? [], [scenes]);

  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Превью для списка: адреса blob'ов живут ровно столько, сколько показан список.
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => {
    const map: Record<string, string> = {};
    for (const s of list) map[s.id] = URL.createObjectURL(s.thumb);
    setThumbs(map);
    return () => {
      for (const url of Object.values(map)) URL.revokeObjectURL(url);
    };
  }, [list]);

  async function nextOrder(): Promise<number> {
    const last = await db.panoScenes.orderBy("order").last();
    return (last?.order ?? -1) + 1;
  }

  async function addFiles(files: FileList | null) {
    if (!files || !files.length) return;
    setNote(null);
    let order = await nextOrder();
    let warned: string | null = null;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setBusy(`Обрабатываю ${i + 1} из ${files.length}…`);
      try {
        const prep = await prepareImage(file);
        warned = warned ?? ratioHint(prep.width, prep.height);
        await db.panoScenes.put({
          id: uid(),
          title: titleFromFile(file.name),
          image: prep.image,
          thumb: prep.thumb,
          width: prep.width,
          height: prep.height,
          order: order++,
          yaw: 0,
          pitch: 0,
          fov: DEFAULT_FOV,
          hotspots: [],
          createdAt: new Date().toISOString(),
        });
      } catch (e) {
        const err = e as { name?: string; message?: string };
        warned =
          err.name === "QuotaExceededError"
            ? "В браузере закончилось место — удалите часть панорам или старые данные."
            : `Не получилось добавить «${file.name}»: ${err.message ?? "неизвестная ошибка"}`;
      }
    }
    setBusy(null);
    setNote(warned);
    if (fileRef.current) fileRef.current.value = "";
  }

  // Демо-тур: три сгенерированные панорамы, уже связанные переходами по кругу.
  async function addDemo() {
    setNote(null);
    setBusy("Рисую демо-панорамы…");
    try {
      const base = await nextOrder();
      const ids = DEMO_PRESETS.map(() => uid());
      for (let i = 0; i < DEMO_PRESETS.length; i++) {
        const preset = DEMO_PRESETS[i];
        const blob = await makeDemoPanorama(preset);
        const prep = await prepareImage(blob);
        const next = DEMO_PRESETS[(i + 1) % DEMO_PRESETS.length];
        const prev = DEMO_PRESETS[(i - 1 + DEMO_PRESETS.length) % DEMO_PRESETS.length];
        await db.panoScenes.put({
          id: ids[i],
          title: preset.title,
          image: prep.image,
          thumb: prep.thumb,
          width: prep.width,
          height: prep.height,
          order: base + i,
          yaw: 0,
          pitch: 0,
          fov: DEFAULT_FOV,
          hotspots: [
            { id: uid(), yaw: rad(90), pitch: rad(-8), label: next.title, targetId: ids[(i + 1) % ids.length] },
            { id: uid(), yaw: rad(-90), pitch: rad(-8), label: prev.title, targetId: ids[(i - 1 + ids.length) % ids.length] },
          ],
          createdAt: new Date().toISOString(),
        });
      }
      setOpenId(ids[0]);
    } catch {
      setNote("Не получилось нарисовать демо-панорамы.");
    } finally {
      setBusy(null);
    }
  }

  // Кольцо переходов: в каждой сцене — стрелка на следующую и на предыдущую.
  async function linkInCircle() {
    if (list.length < 2) return;
    setBusy("Расставляю переходы…");
    for (let i = 0; i < list.length; i++) {
      const scene = list[i];
      const next = list[(i + 1) % list.length];
      const prev = list[(i - 1 + list.length) % list.length];
      const wanted: PanoHotspot[] = [
        { id: uid(), yaw: rad(90), pitch: rad(-8), label: next.title, targetId: next.id },
        { id: uid(), yaw: rad(-90), pitch: rad(-8), label: prev.title, targetId: prev.id },
      ];
      // Не плодим дубликаты: добавляем только те переходы, которых ещё нет.
      const add = wanted.filter((w) => !scene.hotspots.some((h) => h.targetId === w.targetId));
      if (add.length) await db.panoScenes.update(scene.id, { hotspots: [...scene.hotspots, ...add] });
    }
    setBusy(null);
    setNote("Переходы расставлены: вправо — следующая панорама, влево — предыдущая. Место можно поправить в туре (карандаш).");
  }

  async function rename(scene: PanoScene, title: string) {
    await db.panoScenes.update(scene.id, { title });
  }

  async function move(index: number, dir: -1 | 1) {
    const a = list[index];
    const b = list[index + dir];
    if (!a || !b) return;
    await db.panoScenes.update(a.id, { order: b.order });
    await db.panoScenes.update(b.id, { order: a.order });
  }

  async function remove(scene: PanoScene) {
    if (!window.confirm(`Удалить панораму «${scene.title}»?`)) return;
    await db.panoScenes.delete(scene.id);
    // Переходы, которые вели на неё, превращаем в обычные подписи.
    for (const s of list) {
      if (s.id === scene.id) continue;
      if (!s.hotspots.some((h) => h.targetId === scene.id)) continue;
      await db.panoScenes.update(s.id, {
        hotspots: s.hotspots.map((h) => (h.targetId === scene.id ? { ...h, targetId: null } : h)),
      });
    }
  }

  const openScene = openId ? list.find((s) => s.id === openId) : null;

  return (
    <div>
      <h1>360°-тур</h1>
      <div className="muted" style={{ marginTop: -8, marginBottom: 12 }}>
        Панорамы хранятся на устройстве и открываются офлайн. Ничего никуда не отправляется.
      </div>

      {note && (
        <div className="card banner">
          <div className="row spread" style={{ gap: 8, alignItems: "flex-start" }}>
            <div style={{ lineHeight: 1.5 }}>{note}</div>
            <button className="ghost small" onClick={() => setNote(null)} aria-label="Скрыть">✕</button>
          </div>
        </div>
      )}

      <div className="card">
        <button
          className="primary"
          style={{ width: "100%" }}
          disabled={!!busy}
          onClick={() => fileRef.current?.click()}
        >
          📷 Добавить панорамы
        </button>
        <button
          className="ghost"
          style={{ width: "100%", marginTop: 8 }}
          disabled={!!busy}
          onClick={addDemo}
        >
          Показать демо-тур
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => addFiles(e.target.files)}
        />
        <p className="muted" style={{ marginBottom: 0, marginTop: 10, lineHeight: 1.5 }}>
          Подойдёт любой сферический снимок 2:1 — из режима «Панорама 360» на телефоне,
          с экшн-камеры или из Google Street View.
        </p>
      </div>

      {busy && <div className="card center muted">{busy}</div>}

      {list.length > 0 && (
        <>
          <div className="row" style={{ gap: 8, marginBottom: 11 }}>
            <button className="primary grow" onClick={() => setOpenId(list[0].id)}>▶ Открыть тур</button>
            {list.length > 1 && (
              <button className="ghost" disabled={!!busy} onClick={linkInCircle}>Связать по кругу</button>
            )}
          </div>

          <h2>Панорамы · {list.length} шт · {sizeMb(list)} МБ</h2>
          {list.map((s, i) => (
            <div className="card pano-item" key={s.id}>
              <button className="pano-thumb" onClick={() => setOpenId(s.id)} title="Открыть">
                {thumbs[s.id] ? <img src={thumbs[s.id]} alt="" /> : <span className="muted">…</span>}
              </button>
              <div className="grow">
                <input
                  type="text"
                  value={s.title}
                  onChange={(e) => rename(s, e.target.value)}
                  aria-label="Название панорамы"
                />
                <div className="muted" style={{ marginTop: 6 }}>
                  {s.width}×{s.height} · переходов: {s.hotspots.length}
                </div>
                <div className="row" style={{ gap: 6, marginTop: 8 }}>
                  <button className="ghost small" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Выше">↑</button>
                  <button className="ghost small" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="Ниже">↓</button>
                  <button className="ghost small grow" onClick={() => setOpenId(s.id)}>Открыть</button>
                  <button className="ghost small" onClick={() => remove(s)} aria-label="Удалить">🗑</button>
                </div>
              </div>
            </div>
          ))}
        </>
      )}

      {list.length === 0 && !busy && (
        <div className="empty">
          Тура пока нет. Добавьте свои панорамы — или нажмите «Показать демо-тур»,
          чтобы сразу увидеть, как это работает.
        </div>
      )}

      <h2>Как это устроено</h2>
      <div className="card" style={{ lineHeight: 1.55 }}>
        <div>• Панорама разворачивается на сферу: тяните пальцем, щипок — зум.</div>
        <div>• Кнопка ✏️ внутри тура — режим правки: ставьте переходы между панорамами.</div>
        <div>• 🧭 включает поворот по наклону телефона, ↻ — медленный автоповорот.</div>
        <div>• Всё считает сам браузер (WebGL), интернет и ключи не нужны.</div>
      </div>

      {openScene && (
        <PanoViewer
          scenes={list}
          startId={openScene.id}
          onClose={() => setOpenId(null)}
          onChange={(s) => db.panoScenes.put(s)}
        />
      )}
    </div>
  );
}
