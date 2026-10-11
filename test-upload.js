const axios = require('axios');
const FormData = require('form-data');

async function test() {
  try {
    const form = new FormData();
    form.append('title', 'Test Book');
    form.append('author', 'Test Author');
    form.append('format', 'physical');

    const res = await axios.post('http://localhost:8080/api/v1/admin/books', form, {
      headers: {
        ...form.getHeaders(),
        // Add a mock authorization if necessary, or just see if it hits auth error vs validation error
      },
      validateStatus: () => true
    });
    console.log('Status:', res.status);
    console.log('Data:', res.data);
  } catch (e) {
    console.error(e.message);
  }
}
test();
