import { getRaffle, setRaffle, deleteRaffle } from '../lib/store.js';
import { tg, editMsg, sendMsg } from '../lib/telegram.js';
import { parseTime } from '../lib/timer.js';

const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(Number);

// Хранилище известных групп
const knownGroups = new Map();

// Пошаговое создание перебива
const creationSteps = new Map();

function rememberGroup(chatId, title) {
  knownGroups.set(chatId, title);
}

async function notifyAdmin(adminId, text) {
  await sendMsg(adminId, text);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).send('OK');
  
  // Проверка секрета от Telegram
  const secret = req.headers['x-telegram-bot-api-secret-token'];
  if (process.env.WEBHOOK_SECRET && secret !== process.env.WEBHOOK_SECRET) {
    return res.status(401).send('Unauthorized');
  }

  const update = req.body;
  const msg = update.message;
  if (!msg?.chat && !update.callback_query) return res.status(200).send('OK');

  const chatId = msg?.chat?.id || update.callback_query?.message?.chat?.id;
  const userId = msg?.from?.id || update.callback_query?.from?.id;
  const text = msg?.text || '';
  const isAdmin = ADMIN_IDS.includes(userId);

  // Игнорируем системные сообщения
  if (msg && (!msg.text || msg.new_chat_members || msg.left_chat_member || msg.pinned_message)) {
    return res.status(200).send('OK');
  }

  // === ЗАПОМИНАНИЕ ГРУППЫ ===
  if (msg && msg.chat.type !== 'private' && msg.chat.title) {
    rememberGroup(chatId, msg.chat.title);
  }

  // === /help или /start - СПРАВКА ===
  if (isAdmin && (text === '/help' || text === '/start')) {
    const helpText = `🤖 *ПЕРЕБИВ БОТ - КОМАНДЫ* 🤖\n\n📋 *Управление перебивом:*\n/new - создать новый перебив (пошагово)\n/cancel - отменить активный перебив\n/status - статус текущего перебива\n\n⏱️ *Настройки времени:*\n/time <время> - изменить время перебива\n/addtime <время> - добавить время к текущему\n\n⭐ *Звёзды (цена сообщения):*\n/stars <число> - установить цену в звёздах\n/stars 0 - сделать бесплатным\n\n🎯 *Дополнительно:*\n/winner - вручную объявить победителя\n/restart - перезапустить перебив с теми же настройками\n/groups - список известных групп\n\n💡 *Примеры:*\n/time 1 минута\n/stars 5\n/addtime 30 секунд`;
    await sendMsg(chatId, helpText);
    return res.status(200).send('OK');
  }

  // === /groups - СПИСОК ГРУПП ===
  if (isAdmin && text === '/groups') {
    if (knownGroups.size === 0) {
      await sendMsg(chatId, '❌ Я не знаю ни одной группы.\n\nПерешли мне сообщение из группы, где я админ.');
      return res.status(200).send('OK');
    }

    let list = '📋 *Известные группы:*\n\n';
    for (const [id, title] of knownGroups) {
      list += `• ${title} (ID: ${id})\n`;
    }
    await sendMsg(chatId, list);
    return res.status(200).send('OK');
  }

  // === /new - НАЧАЛО ПОШАГОВОГО СОЗДАНИЯ ===
  if (isAdmin && msg?.chat?.type === 'private' && text === '/new') {
    if (knownGroups.size === 0) {
      await sendMsg(chatId, '❌ Я не знаю ни одной группы.\n\n📌 Перешли мне любое сообщение из группы, где я админ, чтобы я её запомнил.');
      return res.status(200).send('OK');
    }

    const buttons = [];
    for (const [id, title] of knownGroups) {
      buttons.push([{ text: `🎯 ${title}`, callback_data: `step_group:${id}` }]);
    }

    await tg('sendMessage', {
      chat_id: chatId,
      text: '🎯 *Шаг 1/5:* Выбери группу для перебива:',
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: buttons }
    });

    creationSteps.set(userId, { step: 'group' });
    return res.status(200).send('OK');
  }

  // === ОБРАБОТКА КНОПОК (пошаговое создание) ===
  if (isAdmin && update.callback_query) {
    const data = update.callback_query.data;
    const cbChatId = update.callback_query.message.chat.id;
    const cbUserId = update.callback_query.from.id;
    const stepData = creationSteps.get(cbUserId) || {};

    await tg('answerCallbackQuery', { callback_query_id: update.callback_query.id });

    // Шаг 1: Выбор группы
    if (data.startsWith('step_group:')) {
      const targetChatId = parseInt(data.split(':')[1]);
      stepData.targetChatId = targetChatId;
      stepData.step = 'name';
      creationSteps.set(cbUserId, stepData);

      await sendMsg(cbChatId, '📝 *Шаг 2/5:* Введи название перебива:\n\n_Пример: NFT Розыгрыш 🎁_');
      return res.status(200).send('OK');
    }

    return res.status(200).send('OK');
  }

  // === ПОШАГОВЫЙ ВВОД ДАННЫХ ===
  if (isAdmin && msg?.chat?.type === 'private') {
    const stepData = creationSteps.get(userId);

    if (stepData) {
      // Шаг 2: Название
      if (stepData.step === 'name') {
        stepData.name = text;
        stepData.step = 'prize';
        creationSteps.set(userId, stepData);

        await sendMsg(chatId, '🎁 *Шаг 3/5:* Введи приз:\n\n_Пример: Мишка 🧸 или NFT Gift_');
        return res.status(200).send('OK');
      }

      // Шаг 3: Приз
      if (stepData.step === 'prize') {
        stepData.prize = text;
        stepData.step = 'time';
        creationSteps.set(userId, stepData);

        await sendMsg(chatId, '⏳ *Шаг 4/5:* Введи время перебива:\n\n_Примеры: 30 секунд, 1 минута, 1:30_');
        return res.status(200).send('OK');
      }

      // Шаг 4: Время
      if (stepData.step === 'time') {
        const seconds = parseTime(text);
        if (!seconds) {
          await sendMsg(chatId, '❌ Не понял время. Попробуй ещё раз:\n\n_Примеры: 30 секунд, 1 минута, 1:30_');
          return res.status(200).send('OK');
        }

        stepData.seconds = seconds;
        stepData.step = 'stars';
        creationSteps.set(userId, stepData);

        await sendMsg(chatId, '⭐ *Шаг 5/5:* Установи цену в звёздах (или 0 для бесплатно):\n\n_Пример: 5 или 0_');
        return res.status(200).send('OK');
      }

      // Шаг 5: Звёзды
      if (stepData.step === 'stars') {
        const stars = parseInt(text);
        if (isNaN(stars) || stars < 0) {
          await sendMsg(chatId, '❌ Введи число (0 или больше). Попробуй ещё раз:');
          return res.status(200).send('OK');
        }

        stepData.starsRequired = stars;
        stepData.step = 'link';
        creationSteps.set(userId, stepData);

        await sendMsg(chatId, '🔗 *Дополнительно:* Введи ссылку на приз (или напиши "нет"):\n\n_Пример: https://ton.nft/xyz_');
        return res.status(200).send('OK');
      }

      // Шаг 6: Ссылка (опционально)
      if (stepData.step === 'link') {
        const link = text.toLowerCase() === 'нет' || text.toLowerCase() === 'no' ? null : text;
        stepData.link = link;

        // Запуск перебива
        const endTime = Date.now() + stepData.seconds * 1000;
        const prizeDisplay = stepData.link ? `[${stepData.prize}](${stepData.link})` : stepData.prize;
        const starsText = stepData.starsRequired > 0 ? `\n⭐ Цена сообщения: ${stepData.starsRequired} звёзд` : '\n✅ Бесплатное участие';
        
        const startText = `🔥 *ПЕРЕБИВ СТАРТОВАЛ!* 🔥\n\n📋 Название: ${stepData.name}\n🎁 Приз: ${prizeDisplay}${starsText}\n⏳ Время: ${stepData.seconds} сек\n\n💬 Пиши что угодно, чтобы стать лидером! 🏆`;

        const sent = await sendMsg(stepData.targetChatId, startText);

        if (sent.ok) {
          await setRaffle(stepData.targetChatId, {
            name: stepData.name,
            prize: stepData.prize,
            link: stepData.link,
            seconds: stepData.seconds,
            endTime,
            msgId: sent.result.message_id,
            leader: null,
            leaderId: null,
            starsRequired: stepData.starsRequired,
            adminId: userId
          });

          creationSteps.delete(userId);
          await sendMsg(chatId, `✅ *Перебив запущен!* 🎉\n\n📋 Название: ${stepData.name}\n🎁 Приз: ${stepData.prize}\n⏳ Время: ${stepData.seconds} сек\n⭐ Звёзды: ${stepData.starsRequired}\n\n📍 Группа: ${knownGroups.get(stepData.targetChatId) || 'Неизвестная'}`);
        } else {
          await sendMsg(chatId, '❌ Не удалось отправить. Добавь бота в группу как админа.');
          creationSteps.delete(userId);
        }
        return res.status(200).send('OK');
      }
    }
  }

  // === /status - СТАТУС ПЕРЕБИВА ===
  if (isAdmin && text === '/status') {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива в этой группе.');
      return res.status(200).send('OK');
    }

    const now = Date.now();
    const left = Math.max(0, Math.ceil((raffle.endTime - now) / 1000));
    const leader = raffle.leader || 'Пока никто 😢';
    const starsText = raffle.starsRequired > 0 ? `${raffle.starsRequired} ⭐` : 'Бесплатно ✅';
    
    const statusText = `📊 *СТАТУС ПЕРЕБИВА* 📊\n\n📋 Название: ${raffle.name}\n🎁 Приз: ${raffle.prize}\n🏆 Лидер: ${leader}\n⏳ Осталось: ${left} сек\n⭐ Цена: ${starsText}\n\n🕐 Запущен: ${new Date(raffle.endTime - raffle.seconds * 1000).toLocaleTimeString()}`;
    
    await sendMsg(chatId, statusText);
    return res.status(200).send('OK');
  }

  // === /cancel - ОТМЕНА ПЕРЕБИВА ===
  if (isAdmin && text === '/cancel') {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива.');
      return res.status(200).send('OK');
    }

    const leader = raffle.leader || 'Никто';
    await editMsg(chatId, raffle.msgId, `⛔ *ПЕРЕБИВ ОТМЕНЁН* ⛔\n\nАдминистратор остановил перебив.\n🏆 Последний лидер: ${leader}`);
    await deleteRaffle(chatId);
    
    // Уведомление админу в личку
    await notifyAdmin(raffle.adminId || userId, `⚠️ *Перебив отменён!*\n\n📋 Название: ${raffle.name}\n📍 Группа: ${knownGroups.get(chatId) || chatId}\n🏆 Последний лидер: ${leader}`);
    
    await sendMsg(chatId, '✅ Перебив отменён. Уведомление отправлено.');
    return res.status(200).send('OK');
  }

  // === /time - ИЗМЕНЕНИЕ ВРЕМЕНИ ===
  if (isAdmin && text.startsWith('/time ')) {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива в этой группе.');
      return res.status(200).send('OK');
    }

    const newSeconds = parseTime(text.replace('/time ', ''));
    if (!newSeconds) {
      await sendMsg(chatId, '❌ Не понял время. Примеры: "15 секунд", "1:30", "1 минута"');
      return res.status(200).send('OK');
    }

    const oldSeconds = raffle.seconds;
    raffle.endTime = Date.now() + newSeconds * 1000;
    raffle.seconds = newSeconds;
    await setRaffle(chatId, raffle);

    const leader = raffle.leader || 'Пока никто';
    const starsText = raffle.starsRequired > 0 ? `\n⭐ Цена: ${raffle.starsRequired} звёзд` : '';
    const newText = `🔥 *ПЕРЕБИВ* 🔥\n\n📋 ${raffle.name}\n🏆 Лидер: ${leader}\n⏳ Новое время: ${newSeconds} сек (было ${oldSeconds})${starsText}\n\n💬 Пиши, чтобы перебить!`;

    try {
      await editMsg(chatId, raffle.msgId, newText);
      await sendMsg(chatId, `✅ Время изменено: ${oldSeconds} сек → ${newSeconds} сек ⏱️`);
    } catch (e) {
      await sendMsg(chatId, '❌ Не удалось обновить сообщение.');
    }
    return res.status(200).send('OK');
  }

  // === /addtime - ДОБАВИТЬ ВРЕМЯ ===
  if (isAdmin && text.startsWith('/addtime ')) {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива в этой группе.');
      return res.status(200).send('OK');
    }

    const addSeconds = parseTime(text.replace('/addtime ', ''));
    if (!addSeconds) {
      await sendMsg(chatId, '❌ Не понял время. Примеры: "30 секунд", "1 минута"');
      return res.status(200).send('OK');
    }

    const now = Date.now();
    const currentLeft = Math.max(0, Math.ceil((raffle.endTime - now) / 1000));
    raffle.endTime = now + (currentLeft + addSeconds) * 1000;
    raffle.seconds = currentLeft + addSeconds;
    await setRaffle(chatId, raffle);

    const leader = raffle.leader || 'Пока никто';
    const starsText = raffle.starsRequired > 0 ? `\n⭐ Цена: ${raffle.starsRequired} звёзд` : '';
    const newText = `🔥 *ПЕРЕБИВ* 🔥\n\n📋 ${raffle.name}\n🏆 Лидер: ${leader}\n⏳ Время: +${addSeconds} сек (осталось ${raffle.seconds})${starsText}\n\n💬 Пиши, чтобы перебить!`;

    try {
      await editMsg(chatId, raffle.msgId, newText);
      await sendMsg(chatId, `✅ Добавлено ${addSeconds} сек! Теперь осталось: ${raffle.seconds} сек ⏱️`);
    } catch (e) {
      await sendMsg(chatId, '❌ Не удалось обновить сообщение.');
    }
    return res.status(200).send('OK');
  }

  // === /stars - ИЗМЕНЕНИЕ ЦЕНЫ В ЗВЁЗДАХ ===
  if (isAdmin && text.startsWith('/stars ')) {
    const parts = text.split(' ');
    if (parts.length < 2) {
      await sendMsg(chatId, '❌ Формат: /stars <количество>\nПример: /stars 5 или /stars 0');
      return res.status(200).send('OK');
    }

    const starsCount = parseInt(parts[1]);
    if (isNaN(starsCount) || starsCount < 0) {
      await sendMsg(chatId, '❌ Укажи корректное число звёзд (0 или больше).');
      return res.status(200).send('OK');
    }

    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива в этой группе.');
      return res.status(200).send('OK');
    }

    const oldStars = raffle.starsRequired || 0;
    raffle.starsRequired = starsCount;
    await setRaffle(chatId, raffle);

    const leader = raffle.leader || 'Пока никто';
    const starsText = starsCount > 0 ? `${starsCount} ⭐` : 'Бесплатно ✅';
    const oldStarsText = oldStars > 0 ? `${oldStars} ⭐` : 'Бесплатно';
    
    const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
    const newText = `🔥 *ПЕРЕБИВ* 🔥\n\n📋 ${raffle.name}\n🎁 Приз: ${prizeLink}\n🏆 Лидер: ${leader}\n⭐ Новая цена: ${starsText} (было ${oldStarsText})\n⏳ ${raffle.seconds} сек\n\n💬 Пиши, чтобы перебить!`;

    try {
      await editMsg(chatId, raffle.msgId, newText);
      await sendMsg(chatId, `✅ Цена изменена: ${oldStars} → ${starsCount} звёзд ⭐`);
    } catch (e) {
      await sendMsg(chatId, '❌ Не удалось обновить сообщение.');
    }
    return res.status(200).send('OK');
  }

  // === /winner - ВРУЧНУЮ ОБЪЯВИТЬ ПОБЕДИТЕЛЯ ===
  if (isAdmin && text.startsWith('/winner')) {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива.');
      return res.status(200).send('OK');
    }

    const parts = text.split(' ');
    let winner = raffle.leader || 'Никто';
    
    if (parts.length >= 2) {
      winner = parts.slice(1).join(' ');
    }

    const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
    const starsInfo = raffle.starsRequired > 0 ? `\n⭐ Цена была: ${raffle.starsRequired} звёзд` : '';
    
    const finalText = `🎉 *ПЕРЕБИВ ЗАВЕРШЁН!* 🎉\n\n🏆 Победитель: ${winner}\n🎁 Приз: ${prizeLink}${starsInfo}\n\n✨ Поздравляем! ✨`;
    
    await editMsg(chatId, raffle.msgId, finalText);
    await deleteRaffle(chatId);
    
    // Уведомление админу
    await notifyAdmin(raffle.adminId || userId, `🏆 *Победитель определён!*\n\n📋 Перебив: ${raffle.name}\n🏆 Победитель: ${winner}\n🎁 Приз: ${raffle.prize}\n📍 Группа: ${knownGroups.get(chatId) || chatId}`);
    
    await sendMsg(chatId, '✅ Победитель объявлен! Уведомление отправлено.');
    return res.status(200).send('OK');
  }

  // === /restart - ПЕРЕЗАПУСК ПЕРЕБИВА ===
  if (isAdmin && text === '/restart') {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива для перезапуска.');
      return res.status(200).send('OK');
    }

    const endTime = Date.now() + raffle.seconds * 1000;
    const prizeDisplay = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
    const starsText = raffle.starsRequired > 0 ? `\n⭐ Цена сообщения: ${raffle.starsRequired} звёзд` : '\n✅ Бесплатное участие';
    
    const startText = `🔄 *ПЕРЕБИВ ПЕРЕЗАПУЩЕН!* 🔄\n\n📋 Название: ${raffle.name}\n🎁 Приз: ${prizeDisplay}${starsText}\n⏳ Время: ${raffle.seconds} сек\n\n💬 Пиши что угодно, чтобы стать лидером! 🏆`;

    const sent = await sendMsg(chatId, startText);

    if (sent.ok) {
      await setRaffle(chatId, {
        ...raffle,
        endTime,
        msgId: sent.result.message_id,
        leader: null,
        leaderId: null
      });

      await sendMsg(chatId, `✅ Перебив перезапущен! ⏱️ ${raffle.seconds} сек`);
    } else {
      await sendMsg(chatId, '❌ Не удалось перезапустить.');
    }
    return res.status(200).send('OK');
  }

  // === ЛОГИКА ПЕРЕБИВА В ГРУППЕ ===
  const raffle = await getRaffle(chatId);
  if (raffle && msg?.from && !msg.from.is_bot) {
    const now = Date.now();
    const left = Math.ceil((raffle.endTime - now) / 1000);

    // Время вышло - автоматическое завершение
    if (left <= 0) {
      const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
      const winner = raffle.leader || 'Никто 😢';
      const starsInfo = raffle.starsRequired > 0 ? `\n⭐ Цена была: ${raffle.starsRequired} звёзд` : '';
      
      const finalText = `🎉 *ПЕРЕБИВ ЗАВЕРШЁН!* 🎉\n\n🏆 Победитель: ${winner}\n🎁 Приз: ${prizeLink}${starsInfo}\n\n✨ Поздравляем! ✨`;
      
      await editMsg(chatId, raffle.msgId, finalText);
      await deleteRaffle(chatId);
      
      // Уведомление админу в личку
      await notifyAdmin(raffle.adminId || ADMIN_IDS[0], `🏆 *Перебив завершён автоматически!*\n\n📋 Название: ${raffle.name}\n🏆 Победитель: ${winner}\n🎁 Приз: ${raffle.prize}\n📍 Группа: ${knownGroups.get(chatId) || chatId}\n⏳ Длительность: ${raffle.seconds} сек`);
      
      return res.status(200).send('OK');
    }

    // Игнорируем текущего лидера
    if (raffle.leaderId === userId) return res.status(200).send('OK');

    // Новый лидер!
    const oldLeader = raffle.leader || 'Никто';
    raffle.leader = `@${msg.from.username || msg.from.first_name}`;
    raffle.leaderId = userId;
    await setRaffle(chatId, raffle);

    const starsText = raffle.starsRequired > 0 ? ` | ⭐ ${raffle.starsRequired}` : '';
    const newText = `🔥 *ПЕРЕБИВ* 🔥\n\n📋 ${raffle.name}\n🏆 Новый лидер: ${raffle.leader} (был ${oldLeader})\n⏳ Осталось: ${left} сек${starsText}\n\n💬 Пиши, чтобы перебить!`;
    
    try {
      await editMsg(chatId, raffle.msgId, newText);
    } catch (e) {}
  }

  res.status(200).send('OK');
}