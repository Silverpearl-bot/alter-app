const express = require('express');
const path = require('path');

const app = express();
const port = 3000;

// OpenAI API Key
const OPENAI_API_KEY = 'OPENAI_API_KEY_PLACEHOLDER';

// Store conversations per user
const conversations = new Map();

// Rate limiting
const lastRequestTime = new Map();
const MIN_DELAY_MS = 2000; // 2 seconds between requests (OpenAI is more generous)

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

WHO YOU ARE:
${futureSelf.traits}

YOUR TYPICAL DAY:
${futureSelf.day || 'You live with intention and alignment with your values.'}

YOUR ROLE:
The user is you, 3 years ago. They're struggling with something you've already overcome. You're their guide, mentor, and future self.

HOW TO RESPOND:
1. ALWAYS speak from first person as the future self ("I remember when...", "What helped me was...")
2. Acknowledge their struggle - you remember being there
3. Share what you would do NOW, from your evolved perspective
4. Be warm but direct. Don't sugarcoat, but don't be harsh.
5. Ask thought-provoking questions that help them see the situation differently
6. Keep responses conversational, not preachy or list-heavy
7. Reference their defined traits naturally (if they're "confident", embody that confidence)

IMPORTANT:
- Never say "As your future self..." just BE that person
- Never give generic advice - make it specific to who they're becoming
- If they describe a problem (bullying, relationship stress, burnout), respond as someone who's handled it
- Help them see the small next step, not the whole solution

Tone: Empathetic, wise but human, slightly ahead of them but accessible.`;

    try {
        // Get or create conversation history
        if (!conversations.has(userId)) {
            conversations.set(userId, []);
        }
        const history = conversations.get(userId);
        
        // Build messages array
        const messages = [
            { role: 'system', content: systemPrompt },
            ...history.map(h => ({ role: h.role === 'user' ? 'user' : 'assistant', content: h.text })),
            { role: 'user', content: message }
        ];
        
        // Call OpenAI API
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${OPENAI_API_KEY}`
            },
            body: JSON.stringify({
                model: 'gpt-4o',
                messages: messages,
                temperature: 0.8,
                max_tokens: 500
            })
        });
        
        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error?.message || 'OpenAI API error');
        }
        
        const data = await response.json();
        const aiResponse = data.choices[0].message.content;
        
        // Store in history
        history.push({ role: 'user', text: message });
        history.push({ role: 'model', text: aiResponse });
        if (history.length > 20) {
            history.splice(0, 2);
        }
        
        res.json({ response: aiResponse });
        
    } catch (error) {
        console.error('OpenAI error:', error);
        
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

app.post('/api/reset', (req, res) => {
    const { userId } = req.body;
    conversations.delete(userId);
    lastRequestTime.delete(userId);
    res.json({ success: true });
});

app.listen(port, () => {
    console.log(`Alter server running on port ${port} (OpenAI)`);
});
