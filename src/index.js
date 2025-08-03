require('dotenv').config();

export default {
  async scheduled(event, env, ctx) {
    const RSS_URL = process.env.RSS_URL;
    const DISCORD_WEBHOOK = process.env.DISCORD_WEBHOOK;
  
    try {
    const isPaused = await env.YKV?.get("paused");
    if (isPaused === "true") {
      console.log("Task paused by 'paused' flag.");
      return;
    }
    const res = await fetch(RSS_URL);
    const text = await res.text();
  
    const formatDate = (rawDateStr, locale = "en-US", timeZone = "Europe/Warsaw") => {
      const date = new Date(rawDateStr);
      return new Intl.DateTimeFormat(locale, {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone,
        hour12: false,
      }).format(date);
    };
    
    const parseDescription = (rawDescription) => {
      const decoded = rawDescription
      .replace(/^<!\[CDATA\[|\]\]>$/g, "") 
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"")
      .replace(/&#039;/g, "'");
    
      const skillsMatch = decoded.match(/Skills:\s*([^]+?)(?=Categories:|$)/i);
      const categoriesMatch = decoded.match(/Categories:\s*([^]+?)$/i);
    
      const skills = skillsMatch?.[1]
      ?.split(",")
      .map(s => s.trim())
      .filter(Boolean) ?? [];
    
      const categories = categoriesMatch?.[1]
      ?.split(",")
      .map(c => c.trim())
      .filter(Boolean) ?? [];
    
      const descriptionText = decoded
      .replace(/Skills:\s*([^]+?)(?=Categories:|$)/i, "")
      .replace(/Categories:\s*([^]+?)$/i, "")
      .trim();
    
      return { descriptionText, skills, categories };
    };
    

    const items = [...text.matchAll(/<item>(.*?)<\/item>/gs)].map(match => {
      const itemContent = match[1];
      const title = itemContent.match(/<title>(.*?)<\/title>/s)?.[1]?.trim();
      const link = itemContent.match(/<link>(.*?)<\/link>/s)?.[1]?.trim();
      const pubDate = itemContent.match(/<pubDate>(.*?)<\/pubDate>/s)?.[1]?.trim();
      const rawDescription = itemContent.match(/<description>(.*?)<\/description>/s)?.[1]?.trim();
      const { descriptionText, skills, categories } = parseDescription(rawDescription);
      const site = itemContent.match(/<params>(.*?)<\/params>/s)?.[1]?.trim().match(/<site>(.*?)<\/site>/s)?.[1]?.trim();
      return { title, link, pubDate, description: descriptionText, skills, categories, site };
    });
  
    if (!items.length) {
      console.log("RSS contains no items.");
      return;
    }
  
    const lastPosted = await env.YKV.get("last_posted");
    let newItems = [];
  
    for (const item of items) {
      if (item.link === lastPosted) break;

      const parsedTitle = item.title.match(/^(?<job>.*?)(?:\s+\((?<paymentType>Hourly Rate|Fixed Price):\s*(?<price>(?:\d+|\d{1,3}(?:,\d{3})*)(?:\s*-\s*(?:\d+|\d{1,3}(?:,\d{3})*))?)(?:\s*(?<currency>[A-Za-z]{3}))?\))?\s*$/i);

      newItems.push({
      "title": item.title,
      "link": item.link,
      "pubDate": item.pubDate,
      "description": item.description,
      "skills": item.skills,
      "categories": item.categories,
      "site": item.site,
      "job": parsedTitle?.groups?.job,
      "paymentType": parsedTitle?.groups?.paymentType,
      "price": parsedTitle?.groups?.price,
      "currency": parsedTitle?.groups?.currency,
      });
      if (newItems.length >= 10) break; 
    }
  
    newItems = newItems.reverse();
    
    // for (const newItem of newItems) {
    // console.log(JSON.stringify(newItem, null, 4));}

    for (const newItem of newItems) {
      await new Promise(resolve => setTimeout(resolve, 1000)); // 1 second delay
      const response = await fetch(DISCORD_WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
content: `🆕 **${newItem.job || newItem.title}**  📅 ${formatDate(newItem.pubDate)}
**📌**  ${(newItem.description || "N/A").replace(/\n{2,}/g, "\n")}
🔗 ${newItem.site ? '['+newItem.site.replace("https://www.", "").replace("https://", "").replace("http://").split("/")[0]+']' : "[More details]"}(${newItem.link}) 
\`${newItem.paymentType == "Fixed Price" ? '💵 ' + newItem.paymentType : newItem.paymentType == "Hourly Rate" ? "💰 " + newItem.paymentType : "N/A"}: ${newItem?.price ? newItem.price+" "+(newItem?.currency ? newItem.currency : "$") : "N/A"}\`

**🛠️ Required skills:**  
${newItem.skills.map(skill => `\`${skill}\``).join(" * ") || "N/A"}

**📂 Categories:**  
${newItem.categories.map(category => `\`${category}\``).join(" * ") || "N/A"}`,
flags: 4096
        }),
      });
      if (!response.ok) {
      console.error("Error sending to Discord:", response.statusText);
      continue;
      }
      console.log("Sent to Discord:", JSON.stringify(newItem, null, 2));
    }
  
    if (newItems.length > 0) {
      const lastSent = newItems[newItems.length - 1];
      await env.YKV.put("last_posted", lastSent.link);
      console.log("YKV updated:", lastSent.link);
    } else {
      console.log("No new items found.");
    }
  
    } catch (err) {
    console.error("Error in scheduled script:", err);
    }
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
  
    switch (path) {
    case "/pause":
      await env.YKV.put("paused", "true");
      return new Response("⏸️ Automation paused.");
  
    case "/resume":
      await env.YKV.delete("paused");
      return new Response("▶️ Automation resumed.");
  
    case "/status":
      const paused = await env.YKV.get("paused");
      return new Response(`Status: ${paused === "true" ? "⏸️ Paused" : "✅ Active"}`);
  
    case "/run":
      await this.scheduled({}, env, ctx);
      return new Response("🔁 Manually executed");

    case "/clear":
      await env.YKV.delete("last_posted");
      return new Response("🗑️ last_posted cleared.");
  
    default:
      return new Response("❓ Unknown path. Use /pause, /resume, /status or /run");
    }
  }
  
};