import { useEffect } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import Today from "./screens/Today";
import Add from "./screens/Add";
import Money from "./screens/Money";
import Stats from "./screens/Stats";
import Tour from "./screens/Tour";
import Settings from "./screens/Settings";
import { getProfile } from "./db";
import { PUSH_CONFIGURED } from "./config";
import { prefsFromProfile, subscribeToPush } from "./logic/push";
import {
  clearMoneyReminders,
  clearWaterReminders,
  scheduleMoneyReminders,
  scheduleWaterReminders,
} from "./logic/notify";

const TABS = [
  { to: "/", ico: "📅", label: "План", end: true },
  { to: "/add", ico: "✍️", label: "Добавить", end: false },
  { to: "/budget", ico: "💰", label: "Бюджет", end: false },
  { to: "/stats", ico: "📊", label: "Прогресс", end: false },
  { to: "/tour", ico: "🌐", label: "Тур", end: false },
  { to: "/settings", ico: "⚙️", label: "Настройки", end: false },
];

export default function App() {
  useEffect(() => {
    getProfile().then((p) => {
      if (!p.notifications) return;
      if (PUSH_CONFIGURED) {
        // Бэкенд настроен — вода и бюджет идут настоящим push, локальные таймеры не нужны
        // (иначе уведомление придёт дважды, пока приложение открыто). Заодно освежаем подписку.
        subscribeToPush(prefsFromProfile(p));
      } else {
        // Бэкенд ещё не подключён — локальный фолбэк, работает только пока открыто.
        if (p.moneyReminders) scheduleMoneyReminders();
        if (p.waterReminders) scheduleWaterReminders();
      }
    });
    return () => {
      clearMoneyReminders();
      clearWaterReminders();
    };
  }, []);

  return (
    <div className="app">
      <div className="screen">
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="/add" element={<Add />} />
          <Route path="/budget" element={<Money />} />
          <Route path="/stats" element={<Stats />} />
          <Route path="/tour" element={<Tour />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </div>
      <nav className="nav">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => (isActive ? "active" : "")}>
            <span className="ico">{t.ico}</span>
            <span className="lbl">{t.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
