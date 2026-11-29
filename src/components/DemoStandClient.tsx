"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, ShieldCheck, Sparkles } from "lucide-react";
import type { StandVersion } from "@/lib/public-contract";

interface DemoStandClientProps {
  version: StandVersion;
}

export function DemoStandClient({ version }: DemoStandClientProps) {
  const [name, setName] = useState("Алия Серикова");
  const [email, setEmail] = useState("demo@kaspianflow.example");
  const [company, setCompany] = useState("Kaspian Flow");
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/stand/${version}/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, company }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !json.ok) {
        setErrorMsg(json.error || "Ошибка отправки формы");
      } else {
        setSubmittedMsg(json.message || "Заявка отправлена");
      }
    } catch {
      setErrorMsg("Сетевая ошибка отправки");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F766E] text-sm font-bold text-white">
              KF
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              Kaspian Flow
            </span>
            <span className="ml-2 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
              stand: {version}
            </span>
          </div>
          <nav className="hidden items-center gap-6 text-sm text-slate-600 sm:flex">
            <span>Продукт</span>
            <span>Тарифы</span>
            <span>Безопасность</span>
          </nav>
        </div>
      </header>

      <main className="mx-auto grid max-w-5xl gap-8 px-6 py-12 lg:grid-cols-12 lg:items-center">
        <div className="space-y-5 lg:col-span-6">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-800">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Тестовый стенд перед релизом (вымышленные данные)</span>
          </span>
          <h1 className="font-display text-4xl font-bold tracking-tight text-slate-900">
            Автоматизируйте приём заявок без потери лидов
          </h1>
          <p className="text-base leading-relaxed text-slate-600">
            Демонстрационная страница вымышленного B2B-сервиса Kaspian Flow с формой обратной
            связи. Используется аудитором для проверки утечки полей API, сохранения заявок и HTTP-заголовков.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-2 text-xs text-slate-600">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="font-mono font-bold text-slate-900">/api/stand/{version}/leads</p>
              <p className="mt-1">Обработчик формы заявки</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="font-mono font-bold text-slate-900">/api/stand/{version}/profile</p>
              <p className="mt-1">Публичный JSON-контракт</p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-slate-900">Оставить заявку</h2>
              <ShieldCheck className="h-5 w-5 text-teal-700" />
            </div>

            {submittedMsg && (
              <div
                data-stand-banner="submitted"
                role="status"
                className="mb-4 flex items-center gap-2.5 rounded-xl border-2 border-emerald-500 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900"
              >
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
                <span>{submittedMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="mb-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="stand-name" className="block text-xs font-semibold text-slate-700">
                  Имя
                </label>
                <input
                  id="stand-name"
                  name="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="stand-email" className="block text-xs font-semibold text-slate-700">
                  Рабочий email
                </label>
                <input
                  id="stand-email"
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="stand-company" className="block text-xs font-semibold text-slate-700">
                  Компания
                </label>
                <input
                  id="stand-company"
                  name="company"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#0F766E] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#0D625B] disabled:opacity-60"
              >
                {submitting ? "Отправка..." : "Отправить заявку"}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
