const mongoose = require('mongoose');

// One document: the user's confirmed nutrition goals and preferences.
// Every field is optional; the app never fills in values the user did not give.
const dietProfileSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'me', unique: true },
    sex: { type: String, enum: ['male', 'female', ''], default: '' },
    age: { type: Number, min: 10, max: 100 },
    heightCm: { type: Number, min: 100, max: 250 },
    weightKg: { type: Number, min: 25, max: 300 },
    activity: { type: String, enum: ['sedentary', 'light', 'moderate', 'active', 'very_active', ''], default: '' },
    objective: { type: String, enum: ['lean_muscle', 'recomposition', 'fat_loss', 'maintain', ''], default: '' },
    kcalTarget: { type: Number, min: 800, max: 6000 },
    proteinTarget: { type: Number, min: 20, max: 400 },
    preferences: { type: String, maxlength: 300, default: '' },
    restrictions: { type: String, maxlength: 300, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('DietProfile', dietProfileSchema);
