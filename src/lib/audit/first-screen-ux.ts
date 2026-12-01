import type { FirstScreenAuditResult, FirstScreenPin } from "./browser-types";

export interface ExtractedViewportElement {
  tag: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  type?: string;
  required?: boolean;
}

export interface DomViewportSnapshot {
  pageTitle: string;
  langAttr: string;
  hasMetaDescription: boolean;
  hasOgImage: boolean;
  horizontalOverflowPx: number;
  brokenImageCount: number;
  h1: ExtractedViewportElement | null;
  ctas: ExtractedViewportElement[];
  formFields: ExtractedViewportElement[];
}

const VIEWPORT_W = 1280;
const VIEWPORT_H = 800;

function toPctBox(el: Pick<ExtractedViewportElement, "x" | "y" | "w" | "h">): {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
} {
  const xPct = Number(Math.max(1.5, Math.min(92, (el.x / VIEWPORT_W) * 100)).toFixed(2));
  const yPct = Number(Math.max(2, Math.min(90, (el.y / VIEWPORT_H) * 100)).toFixed(2));
  const wPct = Number(Math.max(3, Math.min(96 - xPct, (el.w / VIEWPORT_W) * 100)).toFixed(2));
  const hPct = Number(Math.max(2.5, Math.min(95 - yPct, (el.h / VIEWPORT_H) * 100)).toFixed(2));
  return { xPct, yPct, wPct, hPct };
}

/**
 * Deterministically score a captured 1280x800 first-screen DOM snapshot
 * and attach exact percentage DOM pins for overlay visualization.
 */
export function evaluateFirstScreenUx(
  snapshot: DomViewportSnapshot,
  screenshotDataUrl: string,
  meta?: { skippedRequests?: number; limited?: boolean }
): FirstScreenAuditResult {
  let score = 100;
  const pins: FirstScreenPin[] = [];

  // 1. Primary H1 above the fold
  if (!snapshot.h1 || snapshot.h1.text.trim().length < 3) {
    score -= 18;
    pins.push({
      id: "ux-missing-h1",
      severity: "critical",
      xPct: 8,
      yPct: 16,
      wPct: 48,
      hPct: 12,
      titleRu: "Нет чёткого главного заголовка (H1) на первом экране",
      titleEn: "No clear primary H1 headline above the fold",
      detailRu: "Посетитель не видит с первых секунд главный заголовок H1 с сутью предложения.",
      detailEn: "Visitors cannot immediately spot a clear H1 value proposition in the initial 1280×800 frame.",
      fixRu: "Добавьте один заметный H1 (32–56px) в верхней части первого экрана, который сразу отвечает на вопрос «что это и зачем».",
      fixEn: "Place one prominent H1 (32–56px) above the fold clearly stating what the product does and who it is for.",
    });
  } else {
    const h1Text = snapshot.h1.text.trim();
    const box = toPctBox(snapshot.h1);
    const wordCount = h1Text.split(/\s+/).filter(Boolean).length;
    if (wordCount > 16) {
      score -= 6;
      pins.push({
        id: "ux-verbose-h1",
        severity: "tip",
        ...box,
        titleRu: "Перегруженный главный заголовок H1",
        titleEn: "H1 headline is overly long",
        detailRu: `В H1 сейчас ${wordCount} слов — длинный заголовок сложнее считать за 2 секунды.`,
        detailEn: `The H1 contains ${wordCount} words; scanning takes longer on first glance.`,
        fixRu: "Сократите H1 до 5–10 ёмких слов, а детали перенесите в подзаголовок.",
        fixEn: "Tighten the H1 to 5–10 punchy words and move supporting detail into the subheadline.",
      });
    } else {
      pins.push({
        id: "ux-h1-verified",
        severity: "ok",
        ...box,
        titleRu: `Главный заголовок считан: «${h1Text.slice(0, 42)}»`,
        titleEn: `Primary H1 visible above fold: “${h1Text.slice(0, 42)}”`,
        detailRu: "Основной H1 полностью помещается в первый экран 1280×800 и сразу задаёт контекст.",
        detailEn: "A single clear H1 sits cleanly inside the 1280×800 above-the-fold viewport.",
        fixRu: "Заголовок в норме — достаточно следить, чтобы он не сдвигался ниже при добавлении баннеров.",
        fixEn: "Headline hierarchy looks healthy; keep it above the fold across breakpoints.",
      });
    }
  }

  // 2. Primary CTA above the fold & competing CTA detection
  if (snapshot.ctas.length === 0) {
    score -= 16;
    pins.push({
      id: "ux-no-cta",
      severity: "critical",
      xPct: 10,
      yPct: 54,
      wPct: 36,
      hPct: 10,
      titleRu: "На первом экране нет заметного следующего шага (CTA)",
      titleEn: "No clear primary call-to-action above the fold",
      detailRu: "В кадре 1280×800 не найдено явной кнопки действия или ссылки перехода к целевому сценарию.",
      detailEn: "No prominent CTA button or action link was found within the initial 1280×800 frame.",
      fixRu: "Добавьте одну контрастную кнопку с конкретным действием («Попробовать демо», «Открыть отчёт») прямо под оффером.",
      fixEn: "Add a high-contrast primary action button directly beneath the headline and subcopy.",
    });
  } else {
    const primaryCta = snapshot.ctas[0]!;
    const ctaBox = toPctBox(primaryCta);
    if (snapshot.ctas.length >= 6) {
      score -= 8;
      pins.push({
        id: "ux-competing-ctas",
        severity: "warning",
        ...ctaBox,
        titleRu: `Слишком много акцентов на первом экране (${snapshot.ctas.length} кнопок/CTA)`,
        titleEn: `Competing interactive actions above fold (${snapshot.ctas.length} controls)`,
        detailRu: "Большое число равнозначных кнопок рассеивает внимание от главного действия.",
        detailEn: "Multiple visible action triggers compete for attention on the initial screen.",
        fixRu: "Выделите 1 главный CTA акцентным цветом, а второстепенные переведите в текстовые ссылки или контурные кнопки.",
        fixEn: "Keep 1 filled primary CTA button and demote secondary triggers to subtle links or ghost buttons.",
      });
    } else {
      pins.push({
        id: "ux-cta-verified",
        severity: "ok",
        ...ctaBox,
        titleRu: `Главный шаг виден сразу: «${primaryCta.text.slice(0, 34) || "CTA"}»`,
        titleEn: `Primary CTA visible above fold: “${primaryCta.text.slice(0, 34) || "CTA"}”`,
        detailRu: "Посетитель видит понятное следующее действие без прокрутки страницы.",
        detailEn: "Visitors have an immediate next action visible without scrolling.",
        fixRu: "Количество акцентов сбалансировано.",
        fixEn: "Above-the-fold action focus is well balanced.",
      });
    }
  }

  // 3. Intrusive lead form fields (phone before value / too many inputs)
  if (snapshot.formFields.length > 0) {
    const phoneField = snapshot.formFields.find(
      (f) => f.type === "tel" || /phone|тел/i.test(f.text)
    );
    if (phoneField) {
      score -= 10;
      pins.push({
        id: "ux-phone-friction",
        severity: "warning",
        ...toPctBox(phoneField),
        titleRu: "Поле телефона на первом экране повышает трение",
        titleEn: "Phone field above the fold adds conversion friction",
        detailRu: "Запрос номера телефона до демонстрации продукта часто отпугивает посетителей.",
        detailEn: "Asking for a phone number before showing product value causes drop-off.",
        fixRu: "Замените обязательный телефон на рабочий email или быстрое демо без звонка.",
        fixEn: "Replace required phone capture with email-only or a zero-signup interactive preview.",
      });
    } else if (snapshot.formFields.length >= 4) {
      score -= 8;
      pins.push({
        id: "ux-heavy-form",
        severity: "warning",
        ...toPctBox(snapshot.formFields[0]!),
        titleRu: `Длинная форма на первом экране (${snapshot.formFields.length} полей)`,
        titleEn: `Heavy form above the fold (${snapshot.formFields.length} fields)`,
        detailRu: "Большое число полей на старте снижает доходимость до отправки.",
        detailEn: "Collecting too many fields on the opening screen reduces submission completion.",
        fixRu: "Оставьте 1–2 ключевых поля, остальные перенесите на следующий шаг.",
        fixEn: "Trim initial inputs to 1–2 essential fields and defer the rest.",
      });
    }
  }

  // 4. Horizontal overflow at 1280px
  if (snapshot.horizontalOverflowPx > 2) {
    score -= 12;
    pins.push({
      id: "ux-horizontal-overflow",
      severity: "warning",
      xPct: 72,
      yPct: 84,
      wPct: 24,
      hPct: 10,
      titleRu: `Горизонтальное переполнение ширины (+${Math.round(snapshot.horizontalOverflowPx)}px)`,
      titleEn: `Horizontal overflow detected (+${Math.round(snapshot.horizontalOverflowPx)}px)`,
      detailRu: "Ширина контента превышает окно 1280px, появляется горизонтальный скролл.",
      detailEn: "Page content overflows the 1280px viewport horizontally.",
      fixRu: "Проверьте контейнеры без `overflow-x-clip` или фиксированные ширины и замените их на гибкие.",
      fixEn: "Audit wide containers/transforms and constrain with responsive sizing or `overflow-x-clip`.",
    });
  }

  // 5. Broken images rendered in browser
  if (snapshot.brokenImageCount > 0) {
    score -= 14;
    pins.push({
      id: "ux-broken-images",
      severity: "critical",
      xPct: 54,
      yPct: 48,
      wPct: 30,
      hPct: 14,
      titleRu: `Битые изображения на странице (${snapshot.brokenImageCount})`,
      titleEn: `Broken images rendered on page (${snapshot.brokenImageCount})`,
      detailRu: "Chromium зафиксировал теги `<img>`, у которых не загрузился графический ресурс.",
      detailEn: "Chromium found visible `<img>` elements whose image asset failed to load.",
      fixRu: "Проверьте пути к изображениям и ответы сервера для статических ассетов.",
      fixEn: "Fix broken asset paths or missing static files referenced by `<img>` tags.",
    });
  }

  // 6. SEO / Share metadata & <html lang>
  if (!snapshot.hasMetaDescription || !snapshot.hasOgImage || !snapshot.langAttr) {
    score -= 6;
    pins.push({
      id: "ux-meta-tags",
      severity: "tip",
      xPct: 6,
      yPct: 4,
      wPct: 32,
      hPct: 6,
      titleRu: "Неполные мета-теги превью (OG / description / lang)",
      titleEn: "Incomplete preview metadata (OG / description / lang)",
      detailRu: `Статус: lang=${snapshot.langAttr || "—"}, description=${snapshot.hasMetaDescription ? "ok" : "нет"}, og:image=${snapshot.hasOgImage ? "ok" : "нет"}.`,
      detailEn: `Status: lang=${snapshot.langAttr || "missing"}, description=${snapshot.hasMetaDescription ? "ok" : "missing"}, og:image=${snapshot.hasOgImage ? "ok" : "missing"}.`,
      fixRu: "Добавьте `meta[name=description]`, `og:image` и корректный `<html lang>` для предпросмотра ссылок в Telegram/Slack.",
      fixEn: "Configure `<html lang>`, meta description, and `og:image` so shared links render rich previews.",
    });
  }

  return {
    screenshotDataUrl,
    viewport: { width: VIEWPORT_W, height: VIEWPORT_H },
    pageTitle: snapshot.pageTitle,
    score: Math.max(0, Math.min(100, score)),
    horizontalOverflowPx: snapshot.horizontalOverflowPx,
    brokenImageCount: snapshot.brokenImageCount,
    captureComplete: !meta?.limited,
    skippedRequests: meta?.skippedRequests ?? 0,
    metrics: {
      hasH1: Boolean(snapshot.h1),
      h1Text: snapshot.h1?.text ?? null,
      ctaCountAboveFold: snapshot.ctas.length,
      formFieldsAboveFold: snapshot.formFields.length,
      hasMetaDescription: snapshot.hasMetaDescription,
      hasOgImage: snapshot.hasOgImage,
      hasLangAttr: Boolean(snapshot.langAttr),
    },
    pins: pins.slice(0, 8),
  };
}
