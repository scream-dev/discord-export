const Discord = require('discord.js');
const fs = require('fs');
const path = require('path');

const client = new Discord.Client({
    intents: [
        Discord.GatewayIntentBits.Guilds,
        Discord.GatewayIntentBits.GuildMessages,
        Discord.GatewayIntentBits.MessageContent
    ]
});

const CHANNEL_ID = 'YOUR_CHANNEL_ID'; // Channel ID
const UPDATE_INTERVAL_MS = 5 * 60 * 1000; // 5 минут
const JSON_FILE = `messages_${CHANNEL_ID}.json`;
const TXT_FILE = `messages_${CHANNEL_ID}.txt`;

let isUpdating = false;

// Преобразует Message в структурированный объект
function serializeMessage(msg) {
    return {
        message_id: msg.id,
        author: {
            id: msg.author.id,
            username: msg.author.username,
            discriminator: msg.author.discriminator,
            global_name: msg.author.globalName || null,
            bot: msg.author.bot
        },
        content: msg.content,
        created_timestamp: msg.createdTimestamp,
        created_at: msg.createdAt.toISOString(),
        edited_timestamp: msg.editedTimestamp || null,
        attachments: [...msg.attachments.values()].map(att => ({
            id: att.id,
            url: att.url,
            filename: att.name,
            size: att.size,
            content_type: att.contentType
        })),
        embeds: msg.embeds.length > 0 ? msg.embeds.map(embed => ({
            title: embed.title || null,
            description: embed.description || null,
            url: embed.url || null,
            type: embed.type
        })) : []
    };
}

// Загружает существующие сообщения из файла (если есть)
function loadExistingMessages() {
    if (!fs.existsSync(JSON_FILE)) {
        return [];
    }
    try {
        const data = fs.readFileSync(JSON_FILE, 'utf8');
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) {
            return parsed;
        }
        return [];
    } catch (err) {
        console.error('Ошибка при чтении существующего файла:', err.message);
        return [];
    }
}

// Сохраняет массив сообщений в JSON и текстовый файл
function saveMessages(messages) {
    fs.writeFileSync(JSON_FILE, JSON.stringify(messages, null, 2), 'utf8');

    const text = messages
        .map(msg => msg.content)
        .filter(content => content && content.trim() !== '')
        .join('\n');

    fs.writeFileSync(TXT_FILE, text, 'utf8');
}

// Полный экспорт всех сообщений канала (используется при первом запуске)
async function fullExport(channel) {
    console.log('[ПОЛНЫЙ ЭКСПОРТ] Начинаю выгрузку всех сообщений...');

    let allMessages = [];
    let lastId;

    while (true) {
        const options = { limit: 100 };
        if (lastId) {
            options.before = lastId;
        }

        const messages = await channel.messages.fetch(options);

        if (messages.size === 0) {
            break;
        }

        allMessages.push(...messages.values());
        lastId = messages.last().id;

        console.log(`[ПОЛНЫЙ ЭКСПОРТ] Получено: ${allMessages.length} сообщений`);

        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    allMessages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);

    const structured = allMessages.map(serializeMessage);
    saveMessages(structured);

    console.log(`[ПОЛНЫЙ ЭКСПОРТ] Готово! Сохранено ${structured.length} сообщений.`);
    return structured;
}

// Дозагрузка новых сообщений (после самого свежего в базе)
async function incrementalUpdate(channel) {
    const existing = loadExistingMessages();

    if (existing.length === 0) {
        // Базы ещё нет — делаем полный экспорт
        return await fullExport(channel);
    }

    // Ищем самый свежий ID в базе
    const lastMessage = existing.reduce((latest, msg) =>
        msg.created_timestamp > latest.created_timestamp ? msg : latest
    );
    const afterId = lastMessage.message_id;

    console.log(`[ОБНОВЛЕНИЕ] Ищу новые сообщения после ID ${afterId}...`);

    let newMessages = [];
    let currentAfter = afterId;

    // Discord API: fetch с { after } возвращает сообщения новее указанного,
    // начиная с самых старых из новых. Идём вперёд, пока не кончатся.
    while (true) {
        const options = { limit: 100, after: currentAfter };
        const batch = await channel.messages.fetch(options);

        if (batch.size === 0) {
            break;
        }

        // batch отсортирован от новых к старым; нам нужно двигаться вперёд по времени
        const arr = [...batch.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
        newMessages.push(...arr);

        // Самый свежий из полученных становится новым "after"
        currentAfter = arr[arr.length - 1].id;

        console.log(`[ОБНОВЛЕНИЕ] Загружено новых: ${newMessages.length}`);

        if (batch.size < 100) {
            break;
        }

        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    if (newMessages.length === 0) {
        console.log('[ОБНОВЛЕНИЕ] Новых сообщений нет.');
        return existing;
    }

    const serialized = newMessages.map(serializeMessage);

    // На всякий случай защита от дублей (по message_id)
    const existingIds = new Set(existing.map(m => m.message_id));
    const toAppend = serialized.filter(m => !existingIds.has(m.message_id));

    const combined = existing.concat(toAppend);
    combined.sort((a, b) => a.created_timestamp - b.created_timestamp);

    saveMessages(combined);

    console.log(`[ОБНОВЛЕНИЕ] Добавлено ${toAppend.length} новых сообщений. Всего в базе: ${combined.length}.`);
    return combined;
}

// Безопасный запуск обновления (защита от параллельных запусков)
async function runUpdate(channel, source = 'auto') {
    if (isUpdating) {
        console.log(`[${source.toUpperCase()}] Обновление уже выполняется, пропускаю.`);
        return;
    }
    isUpdating = true;
    try {
        await incrementalUpdate(channel);
    } catch (err) {
        console.error(`[${source.toUpperCase()}] Ошибка при обновлении:`, err);
    } finally {
        isUpdating = false;
    }
}

client.on('ready', async () => {
    console.log(`Бот готов! Залогинен как ${client.user.tag}`);

    const channel = await client.channels.fetch(CHANNEL_ID);
    if (!channel || !channel.isTextBased()) {
        console.log('Канал не найден или не текстовый');
        return;
    }

    // Первый запуск: если базы нет — полный экспорт, иначе — дозагрузка
    if (!fs.existsSync(JSON_FILE)) {
        await runUpdate(channel, 'startup-full');
    } else {
        console.log(`Найдена существующая база (${JSON_FILE}), выполняю дозагрузку...`);
        await runUpdate(channel, 'startup-incremental');
    }

    // Периодическое обновление раз в 5 минут
    setInterval(() => {
        runUpdate(channel, 'auto');
    }, UPDATE_INTERVAL_MS);

    console.log(`Автообновление настроено раз в ${UPDATE_INTERVAL_MS / 1000} секунд.`);
    console.log('Команда для ручного обновления: !обновить');
});

// Обработка команды !обновить
client.on('messageCreate', async (message) => {
    if (message.author.bot) return;
    if (message.content.trim().toLowerCase() !== '!обновить') return;

    console.log(`[КОМАНДА] !обновить от ${message.author.username} в #${message.channel.name || message.channel.id}`);

    try {
        const channel = await client.channels.fetch(CHANNEL_ID);
        if (!channel || !channel.isTextBased()) {
            await message.reply('Целевой канал не найден.');
            return;
        }

        if (isUpdating) {
            await message.reply('Обновление уже выполняется, подожди немного.');
            return;
        }

        await message.reply('Начинаю обновление базы...');
        await runUpdate(channel, 'command');
        await message.reply('База обновлена ✅');
    } catch (err) {
        console.error('[КОМАНДА] Ошибка:', err);
        try { await message.reply('Ошибка при обновлении, смотри консоль.'); } catch {}
    }
});

client.login('YOUR_TOKEN_HERE');
