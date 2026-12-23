-- Planned giving content becomes editable in Supervisor tools.
-- Also lets ace_content hold any future content key (lowercase letters and underscores),
-- so new editable sections never need another database change.

alter table public.ace_content drop constraint if exists ace_content_key_check;
alter table public.ace_content add constraint ace_content_key_check check (key ~ '^[a-z_]{1,40}$');

insert into public.ace_content (key, data) values ('planned_giving', $pg${
  "siteUrl": "https://www.usugiftlegacy.org/",
  "siteText": "Full details, the options USU offers, sample wording for a will and the planned giving office's contact information are at:",
  "whatIs": "A planned gift is arranged now but usually reaches USU later, often after the donor's lifetime. It can also be a gift of something other than cash. Many people can make a larger gift this way than they could from their monthly budget, without giving up money they need today.",
  "oneLiner": "Some alumni choose to support USU through their will or by naming USU as a beneficiary on an account. It doesn't cost anything today, and it can make a lasting difference for students.",
  "typesIntro": "These are common types of planned gifts. Not every option suits everyone. usugiftlegacy.org and the planned giving office explain which ones USU accepts and how they work.",
  "types": [
    {
      "name": "Gift in a will or trust",
      "desc": "The donor names USU in their will or living trust. It can be a set amount, a percentage or what's left after family is provided for.",
      "why": "costs nothing now, and they can change it at any time."
    },
    {
      "name": "Beneficiary designation",
      "desc": "The donor names USU as a beneficiary of a retirement account, life insurance policy, or bank or investment account. This is usually done on a form from the account provider.",
      "why": "simple, and it doesn't need a lawyer or a change to their will."
    },
    {
      "name": "Gifts from an IRA",
      "desc": "Donors who are 70½ or older may be able to give directly from their IRA to a charity like USU.",
      "why": "it can be a tax-smart way to give from money they already have to withdraw. They should check details with their advisor."
    },
    {
      "name": "Gifts that pay income",
      "desc": "Some arrangements, such as charitable gift annuities or charitable remainder trusts, let a donor make a gift and receive payments for life.",
      "why": "they can support USU and still receive income."
    },
    {
      "name": "Stock, real estate and other property",
      "desc": "Gifts of stock that has grown in value, land, a home or other property.",
      "why": "they give from assets instead of cash."
    },
    {
      "name": "Life insurance",
      "desc": "Naming USU as a beneficiary of a policy, or giving a policy that's no longer needed.",
      "why": "a modest policy can become a meaningful gift."
    }
  ],
  "alreadyIncluded": "Thank them warmly. This is a big deal. Encourage them to let USU know through usugiftlegacy.org, so the university can thank them and make sure the gift is used the way they intend.",
  "dos": [
    "Listen for cues (see the cues page) and mention planned giving briefly and warmly.",
    "Point them to usugiftlegacy.org.",
    "Offer to have USU's planned giving office follow up, and note their interest in the call record.",
    "Still make the ask from your script when it fits. A planned gift is in addition to annual giving, not a replacement."
  ],
  "donts": [
    "Give tax, legal or financial advice. Say: “That's a great question for your advisor or our planned giving office.”",
    "Ask about the size of their estate, accounts or health.",
    "Push. If they're not interested, thank them and move on.",
    "Take payment or account details for a planned gift over the phone."
  ],
  "cuesIntro": "You don't need to bring up planned giving on every call. Listen for these cues. When you hear one, use or adapt the suggested wording. Keep it short, then let them respond.",
  "cues": [
    {
      "hear": "“I'm retired now” or “I'm on a fixed income.”",
      "say": "“I completely understand. A lot of alumni in retirement support USU in a way that doesn't touch their budget at all, by including USU in their will or naming it as a beneficiary on an account. Would you like me to share where you can learn more?”"
    },
    {
      "hear": "“I can't give right now,” but they clearly love USU.",
      "say": "“That's okay, and thank you for everything you've already done. Some people who can't give today choose to leave a gift to USU in their will. It costs nothing now. Is that something you'd ever consider?”"
    },
    {
      "hear": "“I've been meaning to update my will” or “We're working on our estate plan.”",
      "say": "“That's great timing. If USU has meant a lot to you, some alumni include a gift to USU when they update their plans. usugiftlegacy.org even has sample wording you can share with your attorney.”"
    },
    {
      "hear": "“I've given every year for a long time” or “USU changed my life.”",
      "say": "“Your loyalty means so much. Alumni who feel that way sometimes want their support to continue for future students, through a gift in their will. Would you like to know more about leaving a legacy at USU?”"
    },
    {
      "hear": "“I'll leave something to USU someday.”",
      "say": "“That's wonderful, thank you! If you've already included USU, we'd love to know, so we can thank you properly. And if you're still thinking about it, usugiftlegacy.org walks you through the options.”"
    },
    {
      "hear": "Talk about required IRA withdrawals, taxes or “my accountant says…”",
      "say": "“Some alumni who are 70½ or older give to USU directly from their IRA. Your accountant or our planned giving office could tell you whether that makes sense for you. Would you like the website?”"
    },
    {
      "hear": "Mentions of stock, property or a family business.",
      "say": "“Some people support USU with stock or property instead of cash. Our planned giving office can explain how that works. Would it be okay for them to reach out?”"
    },
    {
      "hear": "“My gift is too small to matter.”",
      "say": "“Every gift matters. And some people are surprised how much they can do through their will or a beneficiary form, without giving anything up today.”"
    }
  ],
  "responses": [
    {
      "title": "“Tell me more.”",
      "text": "“The best place to start is usugiftlegacy.org. It explains the options and has the planned giving office's contact details. Would you also like someone from that office to reach out to you?” Note their interest in the call record."
    },
    {
      "title": "“I've already included USU.”",
      "text": "“Thank you so much. That's incredibly generous! If you haven't already, please let USU know through usugiftlegacy.org, so we can thank you and make sure your gift does what you want.”"
    },
    {
      "title": "A detailed question",
      "text": "“That's a great question, and I want you to get the right answer. Our planned giving office or your own advisor can help with that.” Then offer the website or a follow-up."
    },
    {
      "title": "“Not interested.”",
      "text": "“No problem at all, thank you for listening.” Go back to your script."
    }
  ]
}$pg$::jsonb)
on conflict (key) do nothing;
