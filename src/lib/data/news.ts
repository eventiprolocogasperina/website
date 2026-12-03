import { log } from '@/server/log';
import { neon } from '@neondatabase/serverless';
import { publicCache } from '@/server/public/cache';

export interface NewsArticle {
  id: string;
  slug: string;
  title: string;
  coverImage?: string;
  content: string;
  publishedAt: string;
  author?: string;
  featured: boolean;
  config?: any;
}

function getDb() {
  if (!process.env.POSTGRES_URL) {
    throw new Error('Missing POSTGRES_URL');
  }
  return neon(process.env.POSTGRES_URL);
}

export const getAllNews = publicCache(loadAllNews, 'news-all');

async function loadAllNews(): Promise<NewsArticle[]> {
  try {
    const sql = getDb();
    // Per le liste (home, /notizie, sitemap): niente config (foto del carosello) e solo l'inizio del testo, per l'anteprima.
    const news = await sql`SELECT id, slug, title, "coverImage", left(content, 1500) AS content, "publishedAt", author, featured FROM news ORDER BY "publishedAt" DESC`;
    return news as NewsArticle[];
  } catch (error) {
    log.error('Failed to get all news', { error });
    throw error;
  }
}

export const getNewsBySlug = publicCache(loadNewsBySlug, 'news-slug');

async function loadNewsBySlug(slug: string): Promise<NewsArticle | undefined> {
  try {
    const sql = getDb();
    const news = await sql`SELECT * FROM news WHERE slug = ${slug} LIMIT 1`;
    return news.length > 0 ? (news[0] as NewsArticle) : undefined;
  } catch (error) {
    log.error('Failed to get news by slug', { error });
    throw error;
  }
}
