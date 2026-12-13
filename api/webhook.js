import { getRaffle, setRaffle, deleteRaffle } from '../lib/store.js';
import { tg, editMsg, sendMsg } from '../lib/telegram.js';
import { parseTime } from '../lib/timer.js';

const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(Number);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).send('OK');

  const update = req.body;
  const msg = update.message;
  if (!msg?.chat) return res.status(200).send('OK');

  const chatId = msg.chat.id;
  const userId = msg.from?.id;
  const text = msg.text || '';
  const isAdmin = ADMIN_IDS.includes(userId);

  // Игнорируем системные сообщения
  if (!msg.text || msg.new_chat_members || msg.left_chat_member || msg.pinned_message) {
    return res.status(200).send('OK');
  }

  // === СОЗДАНИЕ ПЕРЕБИВА (Админ в личке) ===
  if (isAdmin && msg.chat.type === 'private' && text.includes('|')) {
    const parts = text.split('|').map(s => s.trim());
    if (parts.length < 3) {
      await sendMsg(chatId, '❌ Формат: Название | Приз | Время [| Ссылка]');
      return res.status(200).send('OK');
    }

    const [name, prize, timeStr, link] = parts;
    const seconds = parseTime(timeStr);
    if (!seconds) {
      await sendMsg(chatId, '❌ Не понял время. Примеры: "30 секунд", "1:30", "1 минута"');
      return res.status(200).send('OK');
    }

    await setRaffle(`draft:${userId}`, { name, prize, link: link || null, seconds });
    await sendMsg(chatId, '✅ Данные сохранены! Перешли мне любое сообщение из группы, где начать перебив.');
    return res.status(200).send('OK');
  }

  // === ПРИВЯЗКА ГРУППЫ (пересланное сообщение) ===
  if (isAdmin && msg.forward_from_chat) {
    const draft = await getRaffle(`draft:${userId}`);
    if (!draft) {
      await sendMsg(chatId, '❌ Сначала отправь данные перебива в формате: Название | Приз | Время');
      return res.status(200).send('OK');
    }

    const targetChat = msg.forward_from_chat.id;
    const endTime = Date.now() + draft.seconds * 1000;

    const startText = `🔥 *Перебив: ${draft.name}*\n🎁 Приз: ${draft.prize}\n⏳ ${draft.seconds} сек\n\nПиши что угодно, чтобы стать лидером!`;
    const sent = await sendMsg(targetChat, startText);

    if (sent.ok) {
      await setRaffle(targetChat, {
        ...draft,
        endTime,
        msgId: sent.result.message_id,
        leader: null,
        leaderId: null
      });
      await deleteRaffle(`draft:${userId}`);
      await sendMsg(chatId, '✅ Перебив запущен!');
    } else {
      await sendMsg(chatId, '❌ Не удалось отправить. Добавь бота в группу как админа.');
    }
    return res.status(200).send('OK');
  }

  // === ИЗМЕНЕНИЕ ВРЕМЕНИ НА ЛЕТУ ===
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

    raffle.endTime = Date.now() + newSeconds * 1000;
    raffle.seconds = newSeconds;
    await setRaffle(chatId, raffle);
    await sendMsg(chatId, `⏳ Время изменено на ${newSeconds} сек! Лидер сохранён.`);
    return res.status(200).send('OK');
  }

  // === ОСТАНОВКА ПЕРЕБИВА ===
  if (isAdmin && text === '/stop') {
    const raffle = await getRaffle(chatId);
    if (!raffle) {
      await sendMsg(chatId, '❌ Нет активного перебива.');
      return res.status(200).send('OK');
    }
    await editMsg(chatId, raffle.msgId, '⛔ Перебив остановлен администратором.');
    await deleteRaffle(chatId);
    await sendMsg(chatId, '✅ Перебив остановлен.');
    return res.status(200).send('OK');
  }

  // === ЛОГИКА ПЕРЕБИВА В ГРУППЕ ===
  const raffle = await getRaffle(chatId);
  if (raffle && msg.from && !msg.from.is_bot) {
    const now = Date.now();
    const left = Math.ceil((raffle.endTime - now) / 1000);

    // Время вышло
    if (left <= 0) {
      const prizeLink = raffle.link ? `[${raffle.prize}](${raffle.link})` : raffle.prize;
      const winner = raffle.leader || 'Никто 😢';
      const finalText = `‼️ *Перебив завершён!*\n\n🏆 Победитель: ${winner}\n🎁 Приз: ${prizeLink}`;
      await editMsg(chatId, raffle.msgId, finalText);
      await deleteRaffle(chatId);
      return res.status(200).send('OK');
    }

    // Игнорируем текущего лидера
    if (raffle.leaderId === userId) return res.status(200).send('OK');

    // Новый лидер!
    raffle.leader = `@${msg.from.username || msg.from.first_name}`;
    raffle.leaderId = userId;
    await setRaffle(chatId, raffle);

    const newText = `🏆 *Перебито!* ${raffle.leader}\n⏳ Осталось: ${left} сек`;
    try {
      await editMsg(chatId, raffle.msgId, newText);
    } catch (e) {
      // Сообщение могло быть удалено
    }
  }

  res.status(200).send('OK');
}