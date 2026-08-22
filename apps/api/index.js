const express = require('express');
const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.send('Idealize API funcionando 🚀');
});

app.listen(PORT, () => {
  console.log(`API corriendo en el puerto ${PORT}`);
});