export const providerAddress = "51 Delafield Ave, Lyndhurst, NJ 07071, USA";

export const information = {
  terminos: {
    es: { title: "Términos y condiciones", sections: [
      ["Proveedor", `AudioNet es un servicio de FRANKO QUEVEDO LLC que opera en Estados Unidos. El sitio se puede consultar desde otros países. Dirección: ${providerAddress}. Contacto: support@audionet.site.`],
      ["Servicio y cuenta", "AudioNet convierte audios en texto y permite revisar, organizar y exportar transcripciones. Revisa las transcripciones antes de usarlas para decisiones o documentos importantes."],
      ["Archivos del usuario", "Conservas tus derechos sobre los archivos que cargas. Debes contar con autorización para grabarlos, compartirlos y transcribirlos. Nos autorizas a procesarlos para prestar el servicio."],
      ["Créditos y cierre de cuenta", "Los minutos comprados no vencen. Las recargas se pagan en USD mediante Square. Puedes cancelar una recarga desde Créditos y consumo si conservas un saldo disponible equivalente a todos los minutos comprados. Consulta Pagos y reembolsos para el procedimiento y las excepciones. Antes de pedir la eliminación de tu cuenta, descarga los archivos que necesites."],
      ["Derechos del consumidor", "Estos términos se aplican respetando los derechos obligatorios del consumidor en la jurisdicción correspondiente. Puedes escribirnos o presentar un reclamo desde el sitio."],
    ] },
    en: { title: "Terms and conditions", sections: [
      ["Provider", `AudioNet is operated in the United States by FRANKO QUEVEDO LLC. The website can be accessed from other countries. Address: ${providerAddress}. Contact: support@audionet.site.`],
      ["Service and account", "AudioNet converts audio into text and lets you review, organize, and export transcripts. Review transcripts before relying on them for important decisions or documents."],
      ["Your files", "You retain your rights to the files you upload. You must have permission to record, share, and transcribe them. You authorize us to process them to provide the service."],
      ["Credits and closing your account", "Purchased minutes do not expire. Top-ups are paid in USD through Square. You can request cancellation in Credits and usage if your available balance covers all minutes purchased. See Payments and refunds for the process and exceptions. Download files you need before requesting account deletion."],
      ["Consumer rights", "These terms apply subject to mandatory consumer rights in the relevant jurisdiction. You can email us or submit a complaint through the site."],
    ] },
  },
  privacidad: {
    es: { title: "Política de privacidad", sections: [
      ["Responsable y contacto", `FRANKO QUEVEDO LLC, ${providerAddress}. Para consultas de privacidad, escribe a support@audionet.site.`],
      ["Información que usamos", "Tratamos los datos de tu cuenta, tus preferencias, los audios y transcripciones que guardas, el historial de uso y créditos, las referencias de pago y reembolso, sus importes, estados y los datos que envías a soporte."],
      ["Procesamiento y proveedores", "Usamos Supabase para autenticación y datos, Cloudflare R2 para archivos, RunPod para procesar audios, Netlify para el sitio y Square para pagos. Los datos pueden procesarse fuera de tu país. No usamos tus audios para entrenar modelos."],
      ["Conservación y eliminación", "Los audios y las transcripciones se conservan sin vencimiento mientras tengas tu cuenta, incluidos los periodos de desactivación, salvo que los elimines. La eliminación de cuenta inicia el borrado de los datos activos con un plazo objetivo de 24 horas. La solicitud incluye un comprobante para consultar el estado."],
      ["Registros separados", "El cierre de cuenta no elimina automáticamente los registros de pagos que conserva el proveedor ni los comprobantes de reclamos o registros que debamos conservar. Consulta por correo el tratamiento de estos registros o de las copias de respaldo."],
      ["Tus solicitudes", "Puedes actualizar tu perfil, desactivar o solicitar la eliminación de tu cuenta. Para pedir acceso, corrección o eliminación adicional, escribe al correo de privacidad."],
    ] },
    en: { title: "Privacy policy", sections: [
      ["Controller and contact", `FRANKO QUEVEDO LLC, ${providerAddress}. For privacy requests, email support@audionet.site.`],
      ["Information we use", "We process account details, preferences, saved audio and transcripts, usage and credit history, payment and refund references, amounts, statuses, and information submitted to support."],
      ["Processing and providers", "We use Supabase for authentication and data, Cloudflare R2 for files, RunPod for audio processing, Netlify for the website, and Square for payments. Data may be processed outside your country. We do not use your audio to train models."],
      ["Retention and deletion", "Audio and transcripts do not expire while you have your account, including while it is deactivated, unless you delete them. Account deletion starts active-data removal with a target of 24 hours. The request includes a receipt you can use to check progress."],
      ["Separate records", "Closing an account does not automatically remove payment records held by the provider, complaint receipts, or records we are required to retain. Contact us about these records or backups."],
      ["Your requests", "You can update your profile, deactivate your account, or request deletion. Email us to request access, correction, or additional removal."],
    ] },
  },
  reembolsos: {
    es: { title: "Pagos y reembolsos", sections: [
      ["Vigencia de los minutos", "Los minutos que compras en AudioNet no vencen. Puedes consultar tu saldo y tus recargas en Créditos y consumo."],
      ["Cancelar una recarga", "Puedes solicitar el reembolso total de una recarga de Square, incluidos los cargos duplicados. En Créditos y consumo, elige Cancelar recarga y solicitar reembolso. Tu saldo disponible, excluidos los minutos reservados, debe cubrir todos los minutos comprados. Esos minutos se retienen al enviar la solicitud. Si se rechaza, se liberan; si se completa el reembolso total, se descuentan definitivamente."],
      ["Transcripciones fallidas", "Una transcripción fallida no se cobra en minutos. Si ves una reserva pendiente o una deducción que no corresponde, comparte el ID del audio con soporte."],
      ["Otras solicitudes", "Revisamos la solicitud en un plazo de dos días. Si la aprobamos, Square devuelve el importe al medio de pago original. Square suele tardar de 2 a 7 días hábiles y el banco otros 2 a 7. Consulta el estado y el importe confirmado en Recargas recientes. Para excepciones o errores de cobro, escribe a soporte sin incluir datos completos de tu tarjeta."],
    ] },
    en: { title: "Payments and refunds", sections: [
      ["Credit validity", "Minutes you purchase on AudioNet do not expire. See Credits and usage for your balance and top-ups."],
      ["Cancel a top-up", "You can request a full refund of a Square top-up, including duplicate charges. In Credits and usage, choose Cancel top-up and request a refund. Your available balance, excluding reserved minutes, must cover all minutes purchased. Those minutes are held on submission, released if rejected, and permanently removed after a completed full refund."],
      ["Failed transcriptions", "Failed transcriptions do not consume minutes. If you see a pending reservation or an incorrect deduction, give support the audio ID."],
      ["Other requests", "We review requests within two days. If approved, Square refunds the original payment method. Square usually takes 2 to 7 business days and the bank another 2 to 7. See Recent top-ups for status and confirmed amount. Contact support for exceptions or billing errors without sharing full card details."],
    ] },
  },
  ayuda: {
    es: { title: "Centro de ayuda", sections: [
      ["Subir y transcribir", "En el panel, elige un archivo de audio y su idioma. Puedes consultar el progreso desde el historial."],
      ["Revisar y exportar", "Abre el reporte para escuchar el audio, editar el texto o exportarlo a Word, PDF o texto."],
      ["Cuenta y seguridad", "En Mi perfil puedes cambiar tu contraseña. En Estado de la cuenta puedes desactivar, reactivar o solicitar la eliminación de tu cuenta."],
      ["Saldo y soporte", "En Créditos y consumo puedes revisar el saldo, solicitar la cancelación de una recarga y seguir el estado de tu reembolso. Si necesitas ayuda, usa el formulario de contacto o escribe a support@audionet.site."],
    ] },
    en: { title: "Help center", sections: [
      ["Upload and transcribe", "In the dashboard, choose an audio file and its language. Check progress in your history."],
      ["Review and export", "Open the report to listen, edit text, or export to Word, PDF, or plain text."],
      ["Account and security", "Change your password in My profile. In Account status, you can deactivate, reactivate, or request account deletion."],
      ["Balance and support", "In Credits and usage, check your balance, request top-up cancellation, and track your refund. If you need help, use the contact form or email support@audionet.site."],
    ] },
  },
  contacto: {
    es: { title: "Contacto y soporte", sections: [["Habla con AudioNet", "Escríbenos a support@audionet.site o usa el formulario. Para cancelar una recarga, ve a Créditos y consumo. Respondemos en un plazo de dos días."]] },
    en: { title: "Contact and support", sections: [["Contact AudioNet", "Email support@audionet.site or use the form. To cancel a top-up, go to Credits and usage. We respond within two days."]] },
  },
  "libro-de-reclamaciones": {
    es: { title: "Libro de Reclamaciones", sections: [["Hoja de reclamación", "Presenta un reclamo por el servicio o una queja por la atención recibida. Atenderemos tu solicitud en un plazo de dos días. Puedes seguir un reembolso de Square desde Créditos y consumo."]] },
    en: { title: "Complaints book", sections: [["Complaint record", "Submit a claim about the service or a complaint about customer care. We respond within two days. Track your Square refund in Credits and usage."]] },
  },
} as const;

export type InformationPage = keyof typeof information;
