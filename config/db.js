const dns = require('dns');
const mongoose = require('mongoose');

async function connectDB(uri = process.env.MONGODB_URI) {
  if (!uri) {
    throw new Error('MONGODB_URI is not defined in environment variables.');
  }

  mongoose.set('strictQuery', true);

  try {
    const conn = await mongoose.connect(uri, {
      autoIndex: true
    });
    console.log(`MongoDB connected: ${conn.connection.host}`);
    return conn;
  } catch (error) {
    // Some Windows/ISP/campus DNS servers refuse SRV lookups (querySrv ECONNREFUSED).
    // Retry once using public DNS servers for mongodb+srv:// URIs.
    if (
      uri.startsWith('mongodb+srv://') &&
      /querySrv/i.test(error.message || '')
    ) {
      try {
        console.warn('Local DNS refused SRV lookup; retrying MongoDB connection with fallback DNS (8.8.8.8, 1.1.1.1)...');
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        const conn = await mongoose.connect(uri, {
          autoIndex: true
        });
        console.log(`MongoDB connected: ${conn.connection.host}`);
        return conn;
      } catch (retryError) {
        console.error('MongoDB connection failed after DNS fallback:', retryError.message);
        throw retryError;
      }
    }

    console.error('MongoDB connection failed:', error.message);
    throw error;
  }
}

module.exports = connectDB;
