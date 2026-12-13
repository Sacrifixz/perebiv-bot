export const config = {
  api: {
    bodyParser: true,
  },
};
import { kv } from '@vercel/kv';

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(Number);

// === TELEGRAM API ===
async function tg(method, params) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    });
    return await res.json();
  } catch (e) {
    console.error('TG API Error:', e);
    return { ok: false };
  }
}

async function sendMsg(chatId, text) {
  return tg('sendMessage', { chat_id: chatId, text, parse_mode: 'Markdown' });
}

async function editMsg(chatId, msgId, text) {
  return tg('editMessageText', { chat_id: chatId, message_id: msgId, text, parse_mode: 'Markdown' });
}

// === STORAGE ===
async function getRaffle(key) {
  try {
    return await kv.get(key);
  } catch (e) {
    console.error('KV Get Error:', e);
    return null;
  }
}

async function setRaffle(key, data) {
  try {
    await kv.set(key, data, { ex: 7200 });
  } catch (e) {
    console.error('KV Set Error:', e);
  }
}

async function deleteRaffle(key) {
  try {
    await kv.del(key);
  } catch (e) {
    console.error('KV Del Error:', e);
  }
}

// === TIME PARSER ===
function parseTime(str) {
  if (!str) return null;
  str = str.toLowerCase().trim();
  
  const units = { 'час': 3600, 'минут': 60, 'секунд': 1, 'мин': 60, 'сек': 1, 'ч': 3600 };
  for (const [word, mult] of Object.entries(units)) {
    const match = str.match(new RegExp(`(\\d+)\\s*${word}`));
    if (match) return parseInt(match[1]) * mult;
  }
  
  const parts = str.split(':').map(Number);
  if (parts.some(isNaN)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  
  return null;
}

// === MAIN HANDLER ===
export default async function handler(req, res) {
  console.log('Webhook received:', req.method);
  
  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true });
  }

  let update;
  try {
    update = req.body;
  } catch (e) {
    console.error('Parse error:', e);
    return res.status(200).json({ ok: true });
  }

  if (!update) {
    return res.status(200).json({ ok: true });
  }

  const msg = update.message;
  const callbackQuery = update.callback_query;

  // Обработка callback кнопок
  if (callbackQuery) {
    const cbChatId = callbackQuery.message.chat.id;
    const cbUserId = callbackQuery.from.id;
    const data = callbackQuery.data;

    await tg('answerCallbackQuery', { callback_query_id: callbackQuery.id });

    if (data.startsWith('step_group:') && ADMIN_IDS.includes(cbUserId)) {
      const targetChatId = parseInt(data.split(':')[1]);
      await setRaffle(`step:${cbUserId}`, { step: 'name', targetChatId });
      await sendMsg(cbChatId, '📝 *Шаг 2/5:* Введи название перебива:\n\n_Пример: NFT Розыгрыш 🎁_');
    }

    return res.status(200).json({ ok: true });
  }

  if (!msg || !msg.chat) {
    return res.status(200).json({ ok: true });
  }

  const chatId = msg.chat.id;
  const userId = msg.from ? msg.from.id : 0;
  const text = msg.text || '';
  const isAdmin = ADMIN_IDS.includes(userId);

  console.log('Message from:', userId, 'Text:', text, 'IsAdmin:', isAdmin);

  // Игнорируем системные сообщения
  if (!text || msg.new_chat_members || msg.left_chat_member || msg.pinned_message) {
    return res.status(200).json({ ok: true });
  }

  // === /start или /help ===
  if (isAdmin && (text === '/start' || text === '/help')) {
    await sendMsg(chatId, `🤖 *ПЕРЕБИВ БОТ* 🤖\n\n/new - создать перебив\n/cancel - отменить\n/status - статус\n/time <время> - изменить время\n/stars <число> - цена в звёздах\n/winner - объявить победителя\n/restart - перезапустить\n/groups - список групп`);
    return res.status(200).json({ ok: true });
  }

  // === /groups ===
  if (isAdmin && text === '/groups') {
    const groups = await getRaffle('known_groups') || {};
    if (Object.keys(groups).length === 0) {
      await sendMsg(chatId, '❌ Нет известных групп. Перешли сообщение из группы.');
    } else {
      let list = '📋 *Группы:*\n\n';
      for (const [id, title] of Object.entries(groups)) {
        list += `• ${title}\n`;
      }
      await sendMsg(chatId, list);
    }
    return res.status(200).json({ ok: true });
  }

  // === Запоминание группы ===
  if (msg.chat.type !== 'private' && msg.chat.title) {
    const groups = await getRaffle('known_groups') || {};
    groups[chatId] = msg.chat.title;
    await setRaffle('known_groups', groups);
  }

  // === /new - начало создания ===
  if (isAdmin && msg.chat.type === 'private' && text === '/new') {
    const groups = await getRaffle('known_groups') || {};
    if (Object.keys(groups).length === 0) {
      await sendMsg(chatId, '❌ Нет известных групп. Перешли сообщение из группы, где я админ.');
      return res.status(200).json({ ok: true });
    }

    const buttons = [];
    for (const [id, title] of Object.entries(groups)) {
      buttons.push([{ text: `🎯 ${title}`, callback_data: `step_group:${id}` }]);
    }

    await tg('sendMessage', {
      chat_id: chatId,
      text: '🎯 *Шаг 1/5:* Выбери группу:',
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: buttons }
    });

    return res.status(200).json({ ok: true });
  }

  // === Пошаговое создание ===
  if (isAdmin && msg.chat.type === 'private') {
    const stepData = await getRaffle(`step:${userId}`);

    if (stepData) {
      if (stepData.step === 'name') {
        stepData.name = text;
        stepData.step = 'prize';
        await setRaffle(`step:${userId}`, stepData);
        await sendMsg(chatId, '🎁 *Шаг 3/5:* Введи приз:\n\n_Пример: Мишка 🧸_');
        return res.status(200).json({ ok: true });
      }

      if (stepData.step === 'prize') {
        stepData.prize = text;
        stepData.step = 'time';
        await setRaffle(`step:${userId}`, stepData);
        await sendMsg(chatId, '⏳ *Шаг 4/5:* Введи время:\n\n_Примеры: 30 секунд, 1 минута_');
        return res.status(200).json({ ok: true });
      }

      if (stepData.step === 'time') {
        const seconds = parseTime(text);
        if (!seconds) {
          await sendMsg(chatId, '❌ Не понял время. Примеры: 30 секунд, 1 минута');
          return res.status(200).json({ ok: true });
        }
        stepData.seconds = seconds;
        stepData.step = 'stars';
        await setRaffle(`step:${userId}`, stepData);
        await sendMsg(chatId, '⭐ *Шаг 5/5:* Цена в звёздах (или 0):\n\n_Пример: 5 или 0_');
        return res.status(200).json({ ok: true });
      }

      if (stepData.step === 'stars') {
        const stars = parseInt(text);
        if (isNaN(stars) || stars < 0) {
          await sendMsg(chatId, '❌ Введи число (0 или больше)');
          return res.status(200).json({ ok: true });
        }
        stepData.starsRequired = stars;
        stepData.step = 'link';
        await setRaffle(`step:${userId}`, stepData);
        await sendMsg(chatId, '🔗 Ссылка на приз (или "нет"):\n\n_Пример: https://..._');
        return res.status(200).json({ ok: true });
      }

      if (stepData.step === 'link') {
        const link = (text.toLowerCase() === 'нет' || text.toLowerCase() === 'no') ? null : text;
        
        const endTime = Date.now() + stepData.seconds * 1000;
        const prizeDisplay = link ? `[${stepData.prize}](${link})` : stepData.prize;
        const starsText = stepData.starsRequired > 0 ? `\n⭐ Цена: ${stepData.starsRequired} звёзд` : '\n✅ Бесплатно';
        
        const startText = `🔥 *ПЕРЕБИВ СТАРТОВАЛ!* 🔥\n\n📋 ${stepData.name}\n🎁 Приз: ${prizeDisplay}${starsText}\n⏳ ${stepData.seconds} сек\n\n💬 Пиши чтобы стать лидером! 🏆`;

        const sent = await sendMsg(stepData.targetChatId, startText);

        if (sent.ok) {
          await setRaffle(stepData.targetChatId, {
            name: stepData.name,
            prize: stepData.prize,
            link: link,
            seconds: stepData.seconds,
            endTime: endTime,
            msgId: sent.result.message_id,
            leader: null,
            leaderId: null,
            starsRequired: stepData.starsRequired,
            adminId: userId
          });

          await deleteRaffle(`step:${userId}`);
          await sendMsg(chatId, `✅ Перебив запущен! 🎉\n\n📋 ${stepData.name}\n⏳ ${stepData.seconds} сек\n⭐ ${stepData.starsRequired} звёзд`);
        } else {
          await sendMsg(chatId, '❌ Ошибка. Добавь бота в группу как админа.');
          await deleteRaffle(`step:${userId}`);
        }
        return res.status(200).json({ ok: true });
      }
    }
  }

  // === /status ===
  if (isAdmin && text === '/status') {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива.');
      return res.status(200).json({ ok: true });
    }

    const left = Math.max(0, Math.ceil((raffle.endTime - Date.now()) / 1000));
    const leader = raffle.leader || 'Никто 😢';
    await sendMsg(chatId, `📊 *СТАТУС*\n\n📋 ${raffle.name}\n🏆 Лидер: ${leader}\n⏳ Осталось: ${left} сек\n⭐ ${raffle.starsRequired || 0} звёзд`);
    return res.status(200).json({ ok: true });
  }

  // === /cancel ===
  if (isAdmin && text === '/cancel') {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива.');
      return res.status(200).json({ ok: true });
    }

    await editMsg(chatId, raffle.msgId, `⛔ *ПЕРЕБИВ ОТМЕНЁН*\n\n🏆 Последний лидер: ${raffle.leader || 'Никто'}`);
    await deleteRaffle(chatId);
    await sendMsg(raffle.adminId || userId, `⚠️ Перебив отменён: ${raffle.name}`);
    await sendMsg(chatId, '✅ Перебив отменён.');
    return res.status(200).json({ ok: true });
  }

  // === /time ===
  if (isAdmin && text.startsWith('/time ')) {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива.');
      return res.status(200).json({ ok: true });
    }

    const newSeconds = parseTime(text.replace('/time ', ''));
    if (!newSeconds) {
      await sendMsg(chatId, '❌ Не понял время. Примеры: 30 секунд, 1 минута');
      return res.status(200).json({ ok: true });
    }

    raffle.endTime = Date.now() + newSeconds * 1000;
    raffle.seconds = newSeconds;
    await setRaffle(chatId, raffle);

    const newText = `🔥 *ПЕРЕБИВ* 🔥\n\n📋 ${raffle.name}\n🏆 Лидер: ${raffle.leader || 'Никто'}\n⏳ Новое время: ${newSeconds} сек\n⭐ ${raffle.starsRequired || 0} звёзд`;
    await editMsg(chatId, raffle.msgId, newText);
    await sendMsg(chatId, `✅ Время изменено на ${newSeconds} сек ⏱️`);
    return res.status(200).json({ ok: true });
  }

  // === /stars ===
  if (isAdmin && text.startsWith('/stars ')) {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива.');
      return res.status(200).json({ ok: true });
    }

    const starsCount = parseInt(text.split(' ')[1]);
    if (isNaN(starsCount) || starsCount < 0) {
      await sendMsg(chatId, '❌ Формат: /stars 5');
      return res.status(200).json({ ok: true });
    }

    const oldStars = raffle.starsRequired || 0;
    raffle.starsRequired = starsCount;
    await setRaffle(chatId, raffle);

    const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
    const newText = `🔥 *ПЕРЕБИВ* 🔥\n\n📋 ${raffle.name}\n🎁 Приз: ${prizeLink}\n🏆 Лидер: ${raffle.leader || 'Никто'}\n⭐ Цена: ${starsCount} звёзд (было ${oldStars})\n⏳ ${raffle.seconds} сек`;
    await editMsg(chatId, raffle.msgId, newText);
    await sendMsg(chatId, `✅ Цена: ${oldStars} → ${starsCount} звёзд ⭐`);
    return res.status(200).json({ ok: true });
  }

  // === /winner ===
  if (isAdmin && text.startsWith('/winner')) {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива.');
      return res.status(200).json({ ok: true });
    }

    const parts = text.split(' ');
    const winner = parts.length >= 2 ? parts.slice(1).join(' ') : (raffle.leader || 'Никто');
    const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;

    await editMsg(chatId, raffle.msgId, `🎉 *ПЕРЕБИВ ЗАВЕРШЁН!* 🎉\n\n🏆 Победитель: ${winner}\n🎁 Приз: ${prizeLink}`);
    await deleteRaffle(chatId);
    await sendMsg(raffle.adminId || userId, `🏆 Победитель: ${winner} в перебиве ${raffle.name}`);
    await sendMsg(chatId, '✅ Победитель объявлен!');
    return res.status(200).json({ ok: true });
  }

  // === /restart ===
  if (isAdmin && text === '/restart') {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет перебива для перезапуска.');
      return res.status(200).json({ ok: true });
    }

    const endTime = Date.now() + raffle.seconds * 1000;
    const prizeDisplay = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
    const starsText = raffle.starsRequired > 0 ? `\n⭐ ${raffle.starsRequired} звёзд` : '\n✅ Бесплатно';

    const sent = await sendMsg(chatId, `🔄 *ПЕРЕБИВ ПЕРЕЗАПУЩЕН!* 🔄\n\n📋 ${raffle.name}\n🎁 Приз: ${prizeDisplay}${starsText}\n⏳ ${raffle.seconds} сек`);

    if (sent.ok) {
      await setRaffle(chatId, { ...raffle, endTime, msgId: sent.result.message_id, leader: null, leaderId: null });
      await sendMsg(chatId, `✅ Перезапущен! ⏱️ ${raffle.seconds} сек`);
    }
    return res.status(200).json({ ok: true });
  }

  // === ЛОГИКА ПЕРЕБИВА ===
  const raffle = await getRaffle(chatId);
  if (raffle && msg.from && !msg.from.is_bot) {
    const left = Math.ceil((raffle.endTime - Date.now()) / 1000);

    if (left <= 0) {
      const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
      const winner = raffle.leader || 'Никто 😢';
      await editMsg(chatId, raffle.msgId, `🎉 *ПЕРЕБИВ ЗАВЕРШЁН!* 🎉\n\n🏆 Победитель: ${winner}\n🎁 Приз: ${prizeLink}`);
      await deleteRaffle(chatId);
      await sendMsg(raffle.adminId || ADMIN_IDS[0], `🏆 Перебив завершён: ${raffle.name}, победитель: ${winner}`);
      return res.status(200).json({ ok: true });
    }

    if (raffle.leaderId === userId) {
      return res.status(200).json({ ok: true });
    }

    raffle.leader = `@${msg.from.username || msg.from.first_name}`;
    raffle.leaderId = userId;
    await setRaffle(chatId, raffle);

    const starsText = raffle.starsRequired > 0 ? ` | ⭐ ${raffle.starsRequired}` : '';
    const newText = `🔥 *ПЕРЕБИВ* 🔥\n\n📋 ${raffle.name}\n🏆 Новый лидер: ${raffle.leader}\n⏳ Осталось: ${left} сек${starsText}`;
    await editMsg(chatId, raffle.msgId, newText);
  }

  return res.status(200).json({ ok: true });
}