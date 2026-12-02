const mongoose = require('mongoose');

// One chat message in the diet conversation. role follows Gemini: 'user' or 'model'.
// card (optional, model messages only): a meal estimate shown with a Confirm & Log button.
const dietMessageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['user', 'model'], required: true },
    text: { type: String, required: true },
    card: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports = mongoose.model('DietMessage', dietMessageSchema);
