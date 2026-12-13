export const config = { api: { bodyParser: true } };

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(Number);

// Простое хранилище в памяти (для перебивов хватает)
const store = new Map();

async function tg(method, params) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  return res.json();
}

async function sendMsg(chatId, text) {
  return tg('sendMessage', { chat_id: chatId, text, parse_mode: 'Markdown' });
}

async function editMsg(chatId, msgId, text) {
  return tg('editMessageText', { chat_id: chatId, message_id: msgId, text, parse_mode: 'Markdown' });
}

function parseTime(str) {
  if (!str) return null;
  str = str.toLowerCase().trim();
  const units = { 'час': 3600, 'минут': 60, 'секунд': 1, 'мин': 60, 'сек': 1 };
  for (const [word, mult] of Object.entries(units)) {
    const match = str.match(new RegExp(`(\\d+)\\s*${word}`));
    if (match) return parseInt(match[1]) * mult;
  }
  const parts = str.split(':').map(Number);
  if (parts.some(isNaN)) return null;
  if (parts.length === 3) return parts[0]*3600 + parts[1]*60 + parts[2];
  if (parts.length === 2) return parts[0]*60 + parts[1];
  return parts[0] || null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).json({ ok: true });
  
  const update = req.body;
  if (!update) return res.status(200).json({ ok: true });
  
  const msg = update.message;
  const cb = update.callback_query;
  
  // Callback кнопки
  if (cb) {
    const data = cb.data;
    const cbChat = cb.message.chat.id;
    const cbUser = cb.from.id;
    
    await tg('answerCallbackQuery', { callback_query_id: cb.id });
    
    if (data.startsWith('grp:') && ADMIN_IDS.includes(cbUser)) {
      const targetChat = parseInt(data.split(':')[1]);
      store.set(`step:${cbUser}`, { step: 'name', targetChat });
      await sendMsg(cbChat, '📝 *Шаг 2/5:* Название перебива:\n\n_Пример: NFT Розыгрыш 🎁_');
    }
    return res.status(200).json({ ok: true });
  }
  
  if (!msg?.chat) return res.status(200).json({ ok: true });
  
  const chatId = msg.chat.id;
  const userId = msg.from?.id || 0;
  const text = msg.text || '';
  const isAdmin = ADMIN_IDS.includes(userId);
  
  if (!text || msg.new_chat_members || msg.left_chat_member) return res.status(200).json({ ok: true });
  
  // Запоминание группы
  if (msg.chat.type !== 'private' && msg.chat.title) {
    if (!store.has('groups')) store.set('groups', {});
    const groups = store.get('groups');
    groups[chatId] = msg.chat.title;
  }
  
  // /start или /help
  if (isAdmin && (text === '/start' || text === '/help')) {
    await sendMsg(chatId, '🤖 *ПЕРЕБИВ БОТ*\n\n/new - создать\n/cancel - отменить\n/status - статус\n/time <время>\n/stars <число>\n/winner - победитель\n/restart - перезапуск\n/groups - группы');
    return res.status(200).json({ ok: true });
  }
  
  // /groups
  if (isAdmin && text === '/groups') {
    const groups = store.get('groups') || {};
    if (Object.keys(groups).length === 0) {
      await sendMsg(chatId, '❌ Нет групп. Перешли сообщение из группы.');
    } else {
      let list = '📋 *Группы:*\n\n';
      for (const t of Object.values(groups)) list += `• ${t}\n`;
      await sendMsg(chatId, list);
    }
    return res.status(200).json({ ok: true });
  }
  
  // /new
  if (isAdmin && msg.chat.type === 'private' && text === '/new') {
    const groups = store.get('groups') || {};
    if (Object.keys(groups).length === 0) {
      await sendMsg(chatId, '❌ Нет групп. Перешли сообщение из группы.');
      return res.status(200).json({ ok: true });
    }
    const buttons = Object.entries(groups).map(([id, t]) => [{ text: `🎯 ${t}`, callback_data: `grp:${id}` }]);
    await tg('sendMessage', { chat_id: chatId, text: '🎯 *Шаг 1/5:* Выбери группу:', parse_mode: 'Markdown', reply_markup: { inline_keyboard: buttons } });
    return res.status(200).json({ ok: true });
  }
  
  // Пошаговое создание
  if (isAdmin && msg.chat.type === 'private') {
    const stepData = store.get(`step:${userId}`);
    if (stepData) {
      if (stepData.step === 'name') {
        stepData.name = text; stepData.step = 'prize';
        await sendMsg(chatId, '🎁 *Шаг 3/5:* Приз:\n\n_Пример: Мишка 🧸_');
        return res.status(200).json({ ok: true });
      }
      if (stepData.step === 'prize') {
        stepData.prize = text; stepData.step = 'time';
        await sendMsg(chatId, '⏳ *Шаг 4/5:* Время:\n\n_Примеры: 30 секунд, 1 минута_');
        return res.status(200).json({ ok: true });
      }
      if (stepData.step === 'time') {
        const sec = parseTime(text);
        if (!sec) { await sendMsg(chatId, '❌ Не понял время'); return res.status(200).json({ ok: true }); }
        stepData.seconds = sec; stepData.step = 'stars';
        await sendMsg(chatId, '⭐ *Шаг 5/5:* Цена в звёздах (или 0):\n\n_Пример: 5 или 0_');
        return res.status(200).json({ ok: true });
      }
      if (stepData.step === 'stars') {
        const stars = parseInt(text);
        if (isNaN(stars) || stars < 0) { await sendMsg(chatId, '❌ Введи число'); return res.status(200).json({ ok: true }); }
        stepData.starsRequired = stars; stepData.step = 'link';
        await sendMsg(chatId, '🔗 Ссылка на приз (или "нет"):\n\n_Пример: https://..._');
        return res.status(200).json({ ok: true });
      }
      if (stepData.step === 'link') {
        const link = (text.toLowerCase() === 'нет' || text.toLowerCase() === 'no') ? null : text;
        const endTime = Date.now() + stepData.seconds * 1000;
        const prizeDisplay = link ? `[${stepData.prize}](${link})` : stepData.prize;
        const starsText = stepData.starsRequired > 0 ? `\n⭐ ${stepData.starsRequired} звёзд` : '\n✅ Бесплатно';
        
        const sent = await sendMsg(stepData.targetChat, `🔥 *ПЕРЕБИВ СТАРТОВАЛ!* 🔥\n\n📋 ${stepData.name}\n🎁 Приз: ${prizeDisplay}${starsText}\n⏳ ${stepData.seconds} сек\n\n💬 Пиши чтобы стать лидером! 🏆`);
        
        if (sent.ok) {
          store.set(stepData.targetChat, {
            name: stepData.name, prize: stepData.prize, link, seconds: stepData.seconds,
            endTime, msgId: sent.result.message_id, leader: null, leaderId: null,
            starsRequired: stepData.starsRequired, adminId: userId
          });
          store.delete(`step:${userId}`);
          await sendMsg(chatId, `✅ Перебив запущен! 🎉\n\n📋 ${stepData.name}\n⏳ ${stepData.seconds} сек`);
        } else {
          await sendMsg(chatId, '❌ Ошибка. Добавь бота в группу как админа.');
          store.delete(`step:${userId}`);
        }
        return res.status(200).json({ ok: true });
      }
    }
  }
  
  // /status
  if (isAdmin && text === '/status') {
    const raffle = store.get(chatId);
    if (!raffle) { await sendMsg(chatId, '❌ Нет активного перебива.'); return res.status(200).json({ ok: true }); }
    const left = Math.max(0, Math.ceil((raffle.endTime - Date.now()) / 1000));
    await sendMsg(chatId, `📊 *СТАТУС*\n\n📋 ${raffle.name}\n🏆 Лидер: ${raffle.leader || 'Никто'}\n⏳ ${left} сек\n⭐ ${raffle.starsRequired || 0} звёзд`);
    return res.status(200).json({ ok: true });
  }
  
  // /cancel
  if (isAdmin && text === '/cancel') {
    const raffle = store.get(chatId);
    if (!raffle) { await sendMsg(chatId, '❌ Нет перебива.'); return res.status(200).json({ ok: true }); }
    await editMsg(chatId, raffle.msgId, `⛔ *ОТМЕНЁН*\n\n🏆 Последний: ${raffle.leader || 'Никто'}`);
    await sendMsg(raffle.adminId, `⚠️ Перебив отменён: ${raffle.name}`);
    store.delete(chatId);
    await sendMsg(chatId, '✅ Отменён.');
    return res.status(200).json({ ok: true });
  }
  
  // /time
  if (isAdmin && text.startsWith('/time ')) {
    const raffle = store.get(chatId);
    if (!raffle) { await sendMsg(chatId, '❌ Нет перебива.'); return res.status(200).json({ ok: true }); }
    const sec = parseTime(text.replace('/time ', ''));
    if (!sec) { await sendMsg(chatId, '❌ Не понял время'); return res.status(200).json({ ok: true }); }
    raffle.endTime = Date.now() + sec * 1000;
    raffle.seconds = sec;
    await editMsg(chatId, raffle.msgId, `🔥 *ПЕРЕБИВ*\n\n📋 ${raffle.name}\n🏆 ${raffle.leader || 'Никто'}\n⏳ Новое время: ${sec} сек`);
    await sendMsg(chatId, `✅ Время: ${sec} сек ⏱️`);
    return res.status(200).json({ ok: true });
  }
  
  // /stars
  if (isAdmin && text.startsWith('/stars ')) {
    const raffle = store.get(chatId);
    if (!raffle) { await sendMsg(chatId, '❌ Нет перебива.'); return res.status(200).json({ ok: true }); }
    const stars = parseInt(text.split(' ')[1]);
    if (isNaN(stars) || stars < 0) { await sendMsg(chatId, '❌ Формат: /stars 5'); return res.status(200).json({ ok: true }); }
    const old = raffle.starsRequired || 0;
    raffle.starsRequired = stars;
    const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
    await editMsg(chatId, raffle.msgId, `🔥 *ПЕРЕБИВ*\n\n📋 ${raffle.name}\n🎁 ${prizeLink}\n🏆 ${raffle.leader || 'Никто'}\n⭐ ${stars} звёзд (было ${old})\n⏳ ${raffle.seconds} сек`);
    await sendMsg(chatId, `✅ Цена: ${old} → ${stars} ⭐`);
    return res.status(200).json({ ok: true });
  }
  
  // /winner
  if (isAdmin && text.startsWith('/winner')) {
    const raffle = store.get(chatId);
    if (!raffle) { await sendMsg(chatId, '❌ Нет перебива.'); return res.status(200).json({ ok: true }); }
    const winner = text.split(' ').slice(1).join(' ') || raffle.leader || 'Никто';
    const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
    await editMsg(chatId, raffle.msgId, `🎉 *ЗАВЕРШЁН!*\n\n🏆 ${winner}\n🎁 ${prizeLink}`);
    await sendMsg(raffle.adminId, `🏆 Победитель: ${winner}`);
    store.delete(chatId);
    await sendMsg(chatId, '✅ Победитель объявлен!');
    return res.status(200).json({ ok: true });
  }
  
  // /restart
  if (isAdmin && text === '/restart') {
    const raffle = store.get(chatId);
    if (!raffle) { await sendMsg(chatId, '❌ Нет перебива.'); return res.status(200).json({ ok: true }); }
    const endTime = Date.now() + raffle.seconds * 1000;
    const prizeDisplay = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
    const starsText = raffle.starsRequired > 0 ? `\n⭐ ${raffle.starsRequired} звёзд` : '\n✅ Бесплатно';
    const sent = await sendMsg(chatId, `🔄 *ПЕРЕЗАПУСК!*\n\n📋 ${raffle.name}\n🎁 ${prizeDisplay}${starsText}\n⏳ ${raffle.seconds} сек`);
    if (sent.ok) {
      store.set(chatId, { ...raffle, endTime, msgId: sent.result.message_id, leader: null, leaderId: null });
      await sendMsg(chatId, `✅ Перезапущен! ⏱️`);
    }
    return res.status(200).json({ ok: true });
  }
  
  // Логика перебива
  const raffle = store.get(chatId);
  if (raffle && msg.from && !msg.from.is_bot) {
    const left = Math.ceil((raffle.endTime - Date.now()) / 1000);
    
    if (left <= 0) {
      const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
      await editMsg(chatId, raffle.msgId, `🎉 *ЗАВЕРШЁН!*\n\n🏆 ${raffle.leader || 'Никто'}\n🎁 ${prizeLink}`);
      await sendMsg(raffle.adminId || ADMIN_IDS[0], `🏆 Перебив завершён: ${raffle.name}`);
      store.delete(chatId);
      return res.status(200).json({ ok: true });
    }
    
    if (raffle.leaderId === userId) return res.status(200).json({ ok: true });
    
    raffle.leader = `@${msg.from.username || msg.from.first_name}`;
    raffle.leaderId = userId;
    const starsText = raffle.starsRequired > 0 ? ` | ⭐ ${raffle.starsRequired}` : '';
    await editMsg(chatId, raffle.msgId, `🔥 *ПЕРЕБИВ*\n\n📋 ${raffle.name}\n🏆 Новый лидер: ${raffle.leader}\n⏳ ${left} сек${starsText}`);
  }
  
  return res.status(200).json({ ok: true });
}