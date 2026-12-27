# المساعد المحلي

راجع [دليل التشغيل](../README.md) لإعداد المفاتيح وتشغيل المشروع. الخادم في `server/`، والواجهة في `src/components/CustomerSalesPanel.jsx`.

إعداد الاتصال في `.env.local`: `GROQ_API_KEY` للمفتاح الأساسي، و`GROQ_API_KEYS` للمفاتيح الاحتياطية مفصولة بفواصل. للاتصال بالمزوّد الآخر، استخدم `ASSISTANT_PROVIDER=openai` مع `OPENAI_API_KEY`. أسماء الإعدادات مطلوبة لتشغيل الخدمة، وتظل قيم المفاتيح على الخادم.

## الإعدادات والبيانات

- إعدادات الباقات والعروض والدفع: `server/sales-config.json`.
- بيانات التشغيل الحقيقي: `.data/assistant/sales.sqlite`.
- بيانات التشغيل التجريبي: `.data/assistant/sales-test.sqlite`.
- لا تحذف قواعد البيانات عند تنظيف الملفات المؤقتة، ولا تضفها أو مفاتيح `.env.local` إلى Git.
- إعدادات TEST الحالية محلية؛ Firebase Hosting ينشر الواجهة فقط ويحتاج المساعد خادم API مستقلًا للموقع المنشور.

## الإدارة

```sh
npm run sales:admin -- config-check
npm run sales:admin -- summary
npm run sales:admin -- customer CUSTOMER_ID
```

الأمر `proof PROOF_ID` يصدر نسخة من إثبات الدفع للمراجعة المحلية. الأمر `review ORDER_ID confirm|reject NOTE` يغيّر نتيجة المراجعة؛ استخدمه بعد فحص الإثبات.

## ملفات التنفيذ

- `sales-intent.mjs`: التحقق من الموافقة والرفض في رسالة العميل.
- `sales-flow.mjs` و`sales-turn.mjs`: انتقالات المحادثة والتسعير والتأكيد.
- `sales-store.mjs`: تخزين العملاء والرسائل والطلبات والإثباتات.
- `provider-keys.mjs`: ترتيب المفاتيح الاحتياطية وفترات الانتظار عند تحديد معدل الاستخدام.

للتحقق محليًا: `npm run test:sales` واختبارات المفاتيح `node --test scripts/provider-keys.test.mjs`.
