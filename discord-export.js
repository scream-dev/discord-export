const Discord = require('discord.js');
const fs = require('fs');

const client = new Discord.Client({
    intents: [
        Discord.GatewayIntentBits.Guilds,
        Discord.GatewayIntentBits.GuildMessages,
        Discord.GatewayIntentBits.MessageContent
    ]
});

client.on('ready', async () => {
    console.log('Bot started!');
    
    const channelId = 'CHECK_LINE_15_OF_THE_CODE'; // Paste the ID of the channel you want to export here
    const channel = await client.channels.fetch(channelId);
    
    if (!channel || !channel.isTextBased()) {
        console.log('Channel not found');
        return;
    }
    
    console.log('Export starting...');
    
    let allMessages = [];
    let lastId;
    
    while (true) {
        const options = { limit: 100 }; // WARNING: A LOW LIMIT MAY CAUSE ERROR 429, AND A HIGH LIMIT MAY CAUSE EXPORT TO TAKE A LONG TIME! DO NOT RECOMMENDED TO CHANGE 
        if (lastId) {
            options.before = lastId;
        }
        
        const messages = await channel.messages.fetch(options);
        
        if (messages.size === 0) {
            break;
        }
        
        allMessages.push(...messages.values());
        lastId = messages.last().id;
        
        console.log(`Received: ${allMessages.length} messages`);
        
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
    
    // Sort by time (from oldest to newest)
    allMessages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
    
    // Structure of JSON
    const structuredData = allMessages.map(msg => ({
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
        attachments: msg.attachments.map(att => ({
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
    }));
    
    // JSON format. Сomment out these lines if you don't want this format
    fs.writeFileSync(
        `messages_${channelId}.json`,
        JSON.stringify(structuredData, null, 2),
        'utf8'
    );
    
    // TXT format. Сomment out these lines if you don't want this format
    const text = allMessages
        .map(msg => msg.content)
        .filter(content => content.trim() !== '')
        .join('\n');
    
    fs.writeFileSync(`messages_${channelId}.txt`, text, 'utf8');
    
    console.log(`Экспортировано ${allMessages.length} сообщений в JSON и текстовый формат!`);
    process.exit(0);
});

client.login('ENTER_YOUR_TOKEN_ON_99_LINE_OF_CODE'); // Create your own bot and add it to the server where the export channel is located. This is a mandatory step. ---> If you do not know how to do it, here is a step-by-step instruction: https://www.writebots.com/discord-bot-token / <--- Direct link to the portal: https://discord.com/developers/home
