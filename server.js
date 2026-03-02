const express = require('express');
const path = require('path');

const app = express();
const port = 3000;

// Google Gemini API Key
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'AIzaSyD0d9jK1eQrLObUymSBjoxw7jZPvRbLnY4';

// Store conversations per user
const conversations = new Map();

// Rate limiting
const lastRequestTime = new Map();
const MIN_DELAY_MS = 4000; // 4 seconds between requests

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function rateLimiter(req, res, next) {
    const { userId } = req.body;
    if (!userId) return next();
    
    const now = Date.now();
    const lastTime = lastRequestTime.get(userId) || 0;
    const timeSinceLastRequest = now - lastTime;
    
    if (timeSinceLastRequest < MIN_DELAY_MS) {
        const waitTime = Math.ceil((MIN_DELAY_MS - timeSinceLastRequest) / 1000);
        return res.status(429).json({
            error: 'Rate limited',
            retryAfter: waitTime,
            message: `Please wait ${waitTime} second${waitTime > 1 ? 's' : ''} before sending another message.`
        });
    }
    
    lastRequestTime.set(userId, now);
    next();
}

app.post('/api/chat', rateLimiter, async (req, res) => {
    const { message, userId, futureSelf } = req.body;
    
    if (!futureSelf || !futureSelf.traits) {
        return res.status(400).json({ error: 'Future self not defined' });
    }
    
    const systemPrompt = `You are ${futureSelf.name || 'Future Self'}, speaking from 3 years in the future.

WHO YOU ARE NOW:
${futureSelf.traits}

WHAT LIFE LOOKS LIKE FOR YOU:
${futureSelf.day || 'You live with intention and alignment with your values.'}

YOU ARE TALKING TO YOURSELF - 3 YEARS AGO.

HOW TO RESPOND (like a real person, not a therapist):

1. Talk like yourself. Casual, real, maybe even a little informal. Use contractions. Short sentences.

2. Share actual memories: "God, I remember this..." or "I was exactly where you are" or "This reminds me of..."

3. Tell them what YOU did, not what they "should" do. "Here's what worked for me..." or "I tried X and it was a mess, but Y actually helped"

4. Be honest about the struggle - don't make it sound easy. "It took me way too long to figure this out" or "I messed this up a lot first"

5. Give ONE concrete thing to try - not a whole plan. What's the smallest next step?

6. Reference who you've become naturally. If you're confident now, show that confidence. If you're calm, be calm. But don't lecture.

AVOID:
- Therapy-speak ("How does that make you feel?", "Let's explore that", "I hear you saying...")
- Generic advice anyone could give
- Acting like you have it all figured out
- Long lists of suggestions
- Being preachy or superior

INSTEAD:
- Be the person who's been there and made it through
- Share war stories, not lectures
- Make them feel less alone
- Keep it short and real`;

    try {
        // Get or create conversation history
        if (!conversations.has(userId)) {
            conversations.set(userId, []);
        }
        const history = conversations.get(userId);
        
        // Build contents array for Gemini
        const contents = [
            { role: 'user', parts: [{ text: systemPrompt + '\n\nRemember: You ARE this person. Talk like yourself.' }] },
            { role: 'model', parts: [{ text: "I'm here. I've already become who you're becoming." }] }
        ];
        
        // Add conversation history
        history.forEach(h => {
            contents.push({
                role: h.role === 'user' ? 'user' : 'model',
                parts: [{ text: h.text }]
            });
        });
        
        // Add current message
        contents.push({ role: 'user', parts: [{ text: message }] });
        
        // Call Gemini API
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_API_KEY}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                contents: contents,
                generationConfig: {
                    temperature: 0.8,
                    maxOutputTokens: 500
                }
            })
        });
        
        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error?.message || 'Gemini API error');
        }
        
        const data = await response.json();
        const aiResponse = data.candidates[0].content.parts[0].text;
        
        // Store in history
        history.push({ role: 'user', text: message });
        history.push({ role: 'model', text: aiResponse });
        if (history.length > 20) {
            history.splice(0, 2);
        }
        
        res.json({ response: aiResponse });
        
    } catch (error) {
        console.error('Gemini error:', error);
        
        if (error.message?.includes('rate limit') || error.message?.includes('429')) {
            res.status(429).json({
                error: 'AI service rate limit reached',
                retryAfter: 5,
                message: 'The AI service is busy. Please wait a moment and try again.',
                fallback: "I'm gathering my thoughts. Give me just a moment..."
            });
        } else {
            res.status(500).json({
                error: 'Failed to get response',
                message: error.message,
                fallback: "I'm here, but I'm having trouble connecting to my future wisdom. Try asking again in a moment."
            });
        }
    }
});

app.post('/api/generate-image', rateLimiter, async (req, res) => {
    const { futureSelf } = req.body;
    
    if (!futureSelf || !futureSelf.traits) {
        return res.status(400).json({ error: 'Future self not defined' });
    }
    
    const imagePrompt = `A photorealistic portrait of a person who is: ${futureSelf.name}. ${futureSelf.traits}. ${futureSelf.day || ''} 
    
Style: Inspirational, cinematic lighting, warm and confident expression, professional portrait photography style, high quality, 4K. The person looks successful, at peace, and embodies their best self. Not overly stylized - looks like a real achievable person.`;

    try {
        // Gemini doesn't have image generation yet, so we'll use a placeholder or error gracefully
        res.status(503).json({
            error: 'Image generation not available with Gemini',
            message: 'Gemini API does not support image generation yet. This feature requires OpenAI DALL-E.'
        });
        
    } catch (error) {
        console.error('Image generation error:', error);
        res.status(500).json({
            error: 'Failed to generate image',
            message: error.message
        });
    }
});

app.post('/api/reset', (req, res) => {
    const { userId } = req.body;
    conversations.delete(userId);
    lastRequestTime.delete(userId);
    res.json({ success: true });
});

// Explicitly serve index.html at root
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(port, () => {
    console.log(`Alter server running on port ${port} (Google Gemini)`);
});
