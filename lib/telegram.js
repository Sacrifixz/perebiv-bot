const TOKEN = process.env.BOT_TOKEN;

export async function tg(method, params) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  return res.json();
}

export async function editMsg(chatId, msgId, text) {
  return tg('editMessageText', {
    chat_id: chatId,
    message_id: msgId,
    text,
    parse_mode: 'Markdown'
  });
}

export async function sendMsg(chatId, text) {
  return tg('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'Markdown'
  });
}