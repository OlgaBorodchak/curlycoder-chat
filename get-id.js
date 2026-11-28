import TelegramBot from 'node-telegram-bot-api'

const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true })

bot.on('message', (msg) => {
  console.log('Твой chat id:', msg.chat.id)
  bot.sendMessage(msg.chat.id, `Твой chat id: ${msg.chat.id}`)
})

console.log('Напиши боту любое сообщение в Telegram')