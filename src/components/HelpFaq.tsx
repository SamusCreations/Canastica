import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { LanguageCode } from '../types/grocery';
import { CRC_TO_USD_RATE } from '../utils/formatters';

type Entry = { q: [string, string]; a: [string, string] };
type Group = { title: [string, string]; items: Entry[] };

const FAQ: Group[] = [
  {
    title: ['Tus datos y privacidad', 'Your data and privacy'],
    items: [
      {
        q: ['¿Qué datos guarda Canastica?', 'What data does Canastica store?'],
        a: [
          'Guardamos lo necesario para que la app funcione: tu nombre, correo y foto de tu cuenta de Google; los hogares a los que perteneces y tu rol; las compras que registras (comercio, fecha, productos, precios y totales); la foto, PDF o XML de cada factura; tu lista de compras, despensa, saldos entre miembros y comprobantes de pago; y tus preferencias de avisos. El tema, el idioma y la moneda se guardan solo en tu dispositivo.',
          'Only what the app needs: your name, email and photo from your Google account; the households you belong to and your role; the purchases you add (store, date, items, prices and totals); the photo, PDF or XML of each receipt; your shopping list, pantry, balances between members and payment proofs; and your alert preferences. Theme, language and currency are kept only on your device.',
        ],
      },
      {
        q: ['¿Qué NO guardamos?', 'What do we NOT store?'],
        a: [
          'No guardamos contraseñas (entras con Google), ni datos de tarjetas o cuentas bancarias, ni tu ubicación, ni tus contactos. Tampoco leemos tu correo: con "Facturas por correo" solo recibimos lo que tú reenvías a la dirección de tu hogar.',
          'We do not store passwords (you sign in with Google), card or bank details, your location or your contacts. We do not read your inbox either: with "Invoices by email" we only receive what you forward to your household address.',
        ],
      },
      {
        q: ['¿Quién puede ver mis compras?', 'Who can see my purchases?'],
        a: [
          'Solo los miembros de tu hogar. Cada hogar está aislado en la base de datos con reglas de seguridad: nadie de otro hogar, ni otros usuarios, puede ver tus compras, fotos o saldos. Los archivos de facturas se guardan en almacenamiento privado y se abren con enlaces temporales. Si compartes una lista con un enlace, quien lo tenga ve solo esa lista, con los permisos que elegiste, y puedes desactivarlo cuando quieras.',
          'Only members of your household. Each household is isolated in the database by security rules: nobody from another household can see your purchases, photos or balances. Receipt files live in private storage and open through temporary links. If you share a list by link, whoever has it sees only that list, with the permissions you chose, and you can turn it off anytime.',
        ],
      },
      {
        q: ['¿Para qué se usa la IA y qué ve?', 'What is the AI used for and what does it see?'],
        a: [
          'La IA solo lee la foto de la factura que escaneas (o el texto que escribes en la lista) para sacar productos y precios. La foto se envía cifrada a nuestro servidor y de ahí al servicio de IA, sin tu nombre ni tu correo, y solo para leer esa factura. Las predicciones, el asistente, el comparador y los resúmenes se calculan sin IA, con tus propios datos. Antes de enviarla, la app recorta y comprime la foto en tu teléfono.',
          'The AI only reads the receipt photo you scan (or the text you type in the list) to extract items and prices. The photo travels encrypted to our server and then to the AI service, without your name or email, only to read that receipt. Predictions, the assistant, the comparison and summaries are calculated without AI, from your own data. Before sending, the app crops and compresses the photo on your phone.',
        ],
      },
      {
        q: ['¿Puedo borrar mis datos?', 'Can I delete my data?'],
        a: [
          'Sí. Puedes eliminar cualquier compra desde su detalle (se borra también su foto). En Ajustes > Cuenta > Eliminar mi cuenta se borran tu perfil, dispositivos y preferencias. Si eres el único miembro del hogar se borra el hogar completo con todas sus compras y archivos; si hay más miembros, tus compras se quedan en el hogar (son datos compartidos) y otro miembro queda como administrador si hacía falta. También puedes exportar todo antes en Ajustes > Datos.',
          'Yes. Delete any purchase from its detail (its photo goes too). Settings > Account > Delete my account removes your profile, devices and preferences. If you are the only member, the whole household is deleted with all its purchases and files; if there are other members, your purchases stay in the household (they are shared data) and another member becomes admin if needed. You can export everything first in Settings > Data.',
        ],
      },
    ],
  },
  {
    title: ['Compras y facturas', 'Purchases and receipts'],
    items: [
      {
        q: ['¿Cómo registro una compra?', 'How do I add a purchase?'],
        a: [
          'Toca el botón verde de Escanear. Tienes tres opciones: 1) Tomar foto: la app recorta el papel, mejora el texto y la IA lee productos, promociones e IVA. 2) Subir archivo: una foto, un PDF o el XML de la factura electrónica (el XML se lee exacto, sin IA). 3) Registrar a mano. Siempre ves la compra antes de guardar: revisa los productos marcados en amarillo, confirma la fecha, quién pagó y el tipo de compra, y toca Guardar. Si la suma no cuadra con el total, la app te avisa.',
          'Tap the green Scan button. You have three options: 1) Take a photo: the app crops the paper, enhances the text and the AI reads items, deals and VAT. 2) Upload a file: a photo, PDF or the e-invoice XML (the XML is read exactly, without AI). 3) Enter it by hand. You always review before saving: check items marked in yellow, confirm the date, who paid and the purchase type, then tap Save. If the items do not add up to the total, the app warns you.',
        ],
      },
      {
        q: ['¿Cómo saco una buena foto?', 'How do I take a good photo?'],
        a: [
          'Pon la factura sobre una mesa oscura, alisada y completa en la foto, con buena luz y sin sombras sobre los precios. La app recorta el fondo y aclara el papel sola. Si la factura es muy larga, puedes subir el PDF o el XML si te lo enviaron por correo. Si la IA está ocupada, puedes dejar la factura en cola y te avisamos cuando esté lista.',
          'Lay the receipt flat on a dark table, fully in the frame, with good light and no shadows over the prices. The app crops the background and brightens the paper on its own. For very long receipts, upload the PDF or XML if you got it by email. If the AI is busy, queue the receipt and we will tell you when it is ready.',
        ],
      },
      {
        q: ['¿Dónde veo todas mis compras?', 'Where do I see all my purchases?'],
        a: [
          'En Inicio > Compras recientes > Ver todo, o en Gastos > Compras. Ahí está la lista completa con buscador por tienda o producto. Toca una compra para ver la factura original, editarla o eliminarla.',
          'Home > Recent purchases > See all, or Spending > Purchases. There you get the full list with a search by store or item. Tap a purchase to see the original receipt, edit it or delete it.',
        ],
      },
      {
        q: ['¿Cómo funcionan las facturas por correo?', 'How do emailed invoices work?'],
        a: [
          'En Ajustes > Facturas por correo eliges una dirección para tu hogar (por ejemplo, familia-perez@…). Dásela a los comercios cuando te pidan correo para la factura electrónica, o crea un filtro en Gmail que reenvíe tus facturas. Cada factura de Hacienda trae el XML, la respuesta de Hacienda y el PDF: si llegan completos y Hacienda la aceptó, se registra sola; si falta algo, aparece en Inicio para que la revises. Los correos sin factura válida se rechazan.',
          'In Settings > Invoices by email you pick an address for your household (e.g. smith-family@…). Give it to stores when they ask for an email for the e-invoice, or set up a Gmail filter that forwards your invoices. Each Hacienda invoice comes with the XML, Hacienda’s response and the PDF: if all arrive and Hacienda accepted it, it is saved on its own; if something is missing, it shows up on Home for review. Emails without a valid invoice are rejected.',
        ],
      },
      {
        q: ['¿Puedo registrar compras que no son del súper?', 'Can I add purchases that are not groceries?'],
        a: [
          'Sí: ferretería, tecnología, ropa, farmacia, mascotas, restaurantes, servicios y más. La app adivina el tipo según la tienda y los productos, y puedes cambiarlo en "Tipo de compra". Esas compras cuentan en tus gastos, presupuesto y exportaciones, pero no van a la despensa ni a la reposición, porque un taladro o una camisa no "se acaban".',
          'Yes: hardware, technology, clothing, pharmacy, pets, restaurants, services and more. The app guesses the type from the store and items, and you can change it in "Purchase type". They count in your spending, budget and exports, but they do not go to the pantry or restock, because a drill or a shirt does not "run out".',
        ],
      },
      {
        q: ['¿Cómo exporto mis compras?', 'How do I export my purchases?'],
        a: [
          'En Ajustes > Datos o en Gastos > Exportar. Eliges fechas y formato: Excel (con hojas de comprobantes, productos y resumen por tipo de compra), PDF para imprimir o CSV. Las columnas siguen la factura electrónica de Hacienda (clave, emisor, cédula, IVA 1% y 13%, totales…). Las facturas por correo o en XML salen completas; las fotos traen fecha, comercio, IVA y totales.',
          'In Settings > Data or Spending > Export. Choose the dates and format: Excel (with receipts, items and a summary by purchase type), PDF to print, or CSV. Columns follow Hacienda’s electronic invoice (key, issuer, ID, 1% and 13% VAT, totals…). Emailed or XML invoices come out complete; photos include date, store, VAT and totals.',
        ],
      },
    ],
  },
  {
    title: ['Ajustes, uno por uno', 'Settings, one by one'],
    items: [
      {
        q: ['Hogar y roles', 'Household and roles'],
        a: [
          'Un hogar agrupa a las personas que comparten compras. Para invitar a alguien, comparte el enlace o el código GLS-… desde Ajustes > Hogar. Los administradores pueden cambiar el presupuesto, la reposición, las alertas y los roles; los miembros registran compras, usan la lista y ven todo. Siempre debe haber al menos un administrador. Puedes pertenecer a varios hogares y cambiar entre ellos en Ajustes > Cuenta.',
          'A household groups the people who share shopping. To invite someone, share the link or the GLS-… code from Settings > Household. Admins can change the budget, restock, alerts and roles; members add purchases, use the list and see everything. There is always at least one admin. You can belong to several households and switch in Settings > Account.',
        ],
      },
      {
        q: ['Presupuesto', 'Budget'],
        a: [
          'Es el monto que el hogar espera gastar al mes. En Inicio ves cuánto llevas, cuánto queda y cuánto puedes gastar por día hasta fin de mes. Cuenta todas las compras del mes, de cualquier tipo. Cada categoría también muestra su gasto; si una pasa su monto, se marca "Excedido".',
          'The amount the household plans to spend per month. Home shows how much you have spent, what is left and how much you can spend per day until month end. It counts every purchase of the month, of any type. Each category shows its spending too; if one goes over, it is marked "Over".',
        ],
      },
      {
        q: ['Apariencia, idioma y moneda', 'Appearance, language and currency'],
        a: [
          `Son preferencias de este dispositivo: cada miembro elige las suyas. El tema "Sistema" sigue el modo claro u oscuro del teléfono. Todo se guarda en colones; si eliges dólares, la app muestra y te deja escribir montos en dólares a ₡${CRC_TO_USD_RATE} por dólar y los convierte al guardar.`,
          `These are per-device preferences: each member chooses their own. The "System" theme follows your phone’s light or dark mode. Everything is stored in colones; if you pick dollars, the app shows and lets you type amounts in dollars at ₡${CRC_TO_USD_RATE} per dollar and converts them when saving.`,
        ],
      },
      {
        q: ['Notificaciones', 'Notifications'],
        a: [
          'Son avisos al teléfono aunque la app esté cerrada. Se activan por dispositivo en Ajustes > Notificaciones y puedes elegir cuáles recibir: cuando alguien agrega algo a la lista, subidas de precio, productos por acabarse, el resumen y facturas nuevas por correo. En iPhone necesitas tener Canastica instalada en la pantalla de inicio (iOS 16.4 o superior). Usa "Enviar una notificación de prueba" para comprobarlas.',
          'Alerts on your phone even when the app is closed. Turn them on per device in Settings > Notifications and choose which ones: someone adds to the list, price increases, items running out, the summary and new emailed invoices. On iPhone, Canastica must be installed on the home screen (iOS 16.4 or later). Use "Send a test notification" to check them.',
        ],
      },
      {
        q: ['Reposición', 'Restock'],
        a: [
          'La app aprende cada cuánto compran un producto y cuánto duran, convirtiendo todo a unidades comparables (ml, g o unidades) y dando más peso a las compras recientes. Con eso estima cuántos días quedan. En Ajustes > Reposición eliges: cuántos meses de historial se analizan (más meses = más estable; menos = reacciona más rápido), con cuántos días de anticipación avisar, y cuántas compras de un producto se necesitan antes de predecirlo. Si tocas "Se acabó" o "Aún queda", la app corrige su ritmo para ese producto.',
          'The app learns how often you buy a product and how long it lasts, converting everything to comparable units (ml, g or units) and weighting recent purchases more. From that it estimates the days left. In Settings > Restock you choose: how many months of history to use (more = steadier; fewer = reacts faster), how many days ahead to warn you, and how many purchases of a product are needed before predicting it. Tapping "Ran out" or "Still have some" corrects its pace for that product.',
        ],
      },
      {
        q: ['Precios y tiendas', 'Prices and stores'],
        a: [
          'Cada vez que registras una compra, la app guarda el precio por kilo, litro o unidad de cada producto en esa tienda. Si un producto sube más del porcentaje que elijas (por defecto 10%) respecto a la última vez, te avisa. El comparador muestra dónde sale más barato cada producto en los últimos 90 días, y la lista sugiere "Más barato en…". En la misma sección puedes agregar tiendas propias (pulpería, ferretería, farmacia…) con su tipo y zona.',
          'Every purchase saves the price per kilo, liter or unit of each item at that store. If a product goes up more than the percentage you choose (10% by default) compared with last time, you get an alert. The comparison shows where each item is cheapest over the last 90 days, and the list suggests "Cheaper at…". In the same section you can add your own stores (corner store, hardware, pharmacy…) with their type and area.',
        ],
      },
      {
        q: ['Resúmenes', 'Summaries'],
        a: [
          'Un resumen semanal o mensual del hogar: cuánto gastaron, en qué categorías, comparado con el periodo anterior, y qué se va a acabar. Llega como notificación (si las tienes activas) y, si quieres, también por correo. Cada miembro elige su frecuencia o "Ninguno". Puedes enviarte uno de prueba para ver cómo se ve.',
          'A weekly or monthly household summary: how much you spent, by category, compared with the previous period, and what is about to run out. It arrives as a notification (if they are on) and, if you want, by email too. Each member picks the frequency or "None". You can send yourself a test one.',
        ],
      },
      {
        q: ['Saldos: compartido o personal', 'Balances: shared or personal'],
        a: [
          'Cada producto puede ser del hogar (se divide en partes iguales entre los miembros) o personal de alguien (lo paga solo esa persona). En Hogar ves cuánto pagó cada uno, cuánto le tocaba y quién le debe a quién, con los pagos mínimos para quedar a mano. Al liquidar puedes adjuntar un comprobante (foto o PDF) y avisamos por correo a quien recibe el pago.',
          'Each item belongs to the household (split equally between members) or to one person (only they pay). In Household you see how much each paid, their share and who owes whom, with the fewest payments to settle up. When settling you can attach proof (photo or PDF) and we email the person receiving the payment.',
        ],
      },
      {
        q: ['Lista de compras y Modo súper', 'Shopping list and Store mode'],
        a: [
          'Escribe varios productos de una vez ("2 L de leche, pan y detergente en Palí") y la app los separa con cantidad, unidad y tienda. La lista se comparte en tiempo real con el hogar, y al registrar una compra se tachan solos los productos que compraste. El Modo súper es para usar dentro de la tienda: lista grande, total aproximado del carrito, cuánto queda del presupuesto y la pantalla siempre encendida.',
          'Type several items at once ("2 L milk, bread and detergent") and the app splits them with quantity, unit and store. The list is shared live with your household, and when you save a purchase the items you bought are checked off on their own. Store mode is for inside the store: a big list, an approximate cart total, the budget left and the screen kept on.',
        ],
      },
      {
        q: ['¿Funciona sin internet?', 'Does it work offline?'],
        a: [
          'Si instalas la app (Ajustes > Datos > Instalar), puedes abrirla sin conexión, ver tus datos y tachar o agregar a la lista. Los cambios se guardan en el teléfono y se suben solos cuando vuelve el internet. Escanear facturas sí necesita conexión.',
          'If you install the app (Settings > Data > Install), you can open it offline, see your data and tick or add to the list. Changes are kept on the phone and upload on their own when you are back online. Scanning receipts does need a connection.',
        ],
      },
    ],
  },
];

/** Frequently asked questions, grouped, as an accordion. */
export const HelpFaq: React.FC<{ lang: LanguageCode }> = ({ lang }) => {
  const i = lang === 'en' ? 1 : 0;
  return (
    <div className="space-y-5">
      {FAQ.map((g) => (
        <section key={g.title[0]}>
          <h4 className="text-xs font-bold uppercase tracking-wider text-avocado-700 dark:text-avocado-300 mb-1">{g.title[i]}</h4>
          <div className="divide-y divide-[var(--glass-border)]">
            {g.items.map((e) => (
              <details key={e.q[0]} className="group py-1">
                <summary className="list-none cursor-pointer min-h-12 flex items-center justify-between gap-3 text-[15px] font-semibold">
                  <span>{e.q[i]}</span>
                  <ChevronDown className="w-4 h-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" />
                </summary>
                <p className="pb-3 pr-6 text-sm leading-relaxed text-[var(--text-secondary)] animate-fade-in">{e.a[i]}</p>
              </details>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
};
