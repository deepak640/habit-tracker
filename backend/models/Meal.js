const mongoose = require('mongoose');

// A meal the user confirmed. Totals are computed on the server from the items.
const mealSchema = new mongoose.Schema(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // local day, YYYY-MM-DD
    name: { type: String, required: true, maxlength: 60 },
    source: { type: String, enum: ['text', 'voice', 'photo'], default: 'text' },
    items: [
      {
        _id: false,
        name: { type: String, required: true, maxlength: 60 },
        quantity: { type: String, default: '', maxlength: 60 },
        kcal: { type: Number, min: 0, max: 5000, default: 0 },
        protein: { type: Number, min: 0, max: 500, default: 0 },
        carbs: { type: Number, min: 0, max: 800, default: 0 },
        fat: { type: Number, min: 0, max: 500, default: 0 },
      },
    ],
    totals: {
      _id: false,
      kcal: { type: Number, default: 0 },
      protein: { type: Number, default: 0 },
      carbs: { type: Number, default: 0 },
      fat: { type: Number, default: 0 },
    },
    // Idempotency: the chat message a card came from, so a card can only be logged once.
    messageId: { type: String },
  },
  { timestamps: true }
);

mealSchema.index({ date: 1 });
mealSchema.index({ messageId: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('Meal', mealSchema);
