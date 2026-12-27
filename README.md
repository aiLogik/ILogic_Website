# ILogik

موقع ILogik بالعربية والإنجليزية، مبني باستخدام React وVite. يتطلب Node.js 24 أو أحدث.

## التشغيل

```sh
npm ci
npm run dev
```

لإنشاء نسخة النشر: `npm run build`. الناتج في `dist/`، ويمكن معاينته باستخدام `npm run preview`. إعداد Firebase Hosting موجود في `firebase.json`.

## النشر التلقائي من GitHub

الريبو: `elsherif10110/ILogic_Website`؛ مشروع Firebase: `ai-logika`.

ملفات `.github/workflows/` تشغّل Node.js 24 وتثبّت الاعتماديات وتختبر المشروع وتبنيه قبل النشر. كل push على `main` ينشر إلى الموقع الحي؛ Pull Requests من فروع داخل الريبو تحصل على رابط معاينة لمدة سبعة أيام.

لربط الحسابات مرة واحدة، شغّل من مجلد المشروع:

```sh
firebase login
firebase init hosting:github --project ai-logika
```

اختر الريبو `elsherif10110/ILogic_Website`، وأمر البناء `npm ci && npm run build`، وفعّل النشر على `main`. إذا سُئلت عن استبدال أي من ملفي workflow الموجودين، اختر **No** للحفاظ على إعدادات Node والاختبارات. أداة Firebase تنشئ صلاحية النشر وتضيف سر GitHub المسمى `FIREBASE_SERVICE_ACCOUNT_AI_LOGIKA`؛ لا تحفظ محتواه في ملفات المشروع.

بعد الربط، راجع التغييرات ثم ارفعها:

```sh
git add .
git commit -m "Set up automatic Firebase Hosting deployment"
git push origin main
```

تابع النتيجة من تبويب Actions في GitHub. هذا المسار ينشر Firebase Hosting فقط؛ لا ينشر خادم المساعد المحلي أو قواعد بياناته.

مرجع الربط: [توثيق Firebase الرسمي](https://firebase.google.com/docs/hosting/github-integration).

## تعديل المحتوى

- الصفحات والمكونات في `src/`، والترجمات في `src/i18n/`؛ راجع [دليل اللغات](LOCALIZATION.md).
- الصور والفيديوهات والخطوط المنشورة في `public/` و`src/assets/`.
- روابط التواصل في `public/social-links.json`؛ راجع [دليل روابط التواصل](SOCIAL_LINKS.md).
- عنوان الموقع المعتمد في `src/seo/siteUrl.js`.

## المساعد المحلي

إعدادات الخادم السرية في `.env.local`. راجع [دليل المساعد](docs/ASSISTANT.md) لإعداد الاتصال بالخدمة. أعد تشغيل خادم التطوير بعد تعديلها، ولا تضع المفاتيح في متغيرات `VITE_`.

إعدادات الباقات والدفع في `server/sales-config.json`. بيانات المساعد محفوظة في `.data/assistant/`؛ احتفظ بها عند نقل المشروع. الأمر `npm run sales:admin -- config-check` يعرض حالة الإعدادات دون تغيير البيانات.

Firebase Hosting ينشر الواجهة فقط. المساعد يحتاج خادم API مربوطًا بالموقع ليعمل على النسخة المنشورة، وإعدادات TEST الحالية مخصصة للتشغيل المحلي.

## التحقق

```sh
npm run lint
node --test scripts/*.test.mjs
npm run build
```
