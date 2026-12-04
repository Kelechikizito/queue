Chapter 1: Introduction
0:099 secondsI'm going to get straight into it. You know, if you're taking part in the Hideera Bounty, it's it's very likely that you're going to be using AI to
0:1717 secondsbuild. Uh, and really what this the intention of this workshop is is not I'm not going to be showing anything fancy.
0:2424 secondsis just going to be showing you the core um set of tools, the the sort of foundational tools that you should be using if you're going to be building
0:3232 secondsquickly on Hideera. So, that's basically going to be the Hideera skills, um the Hideera Docs MCP, and then also if you
0:4040 secondswant a bit of a head start, you can also try out Scaffold HR. Uh and then the other one that you might want to be interested in trying is the Hideera
0:4848 secondsHarness. So, we're just basically going to be giving a bit of coverage across the different agentic tools that you can use. Um, it's probably not going to take too long, which I think is a good thing.
0:5656 secondsI don't want to sort of bore you guys with for you guys and girls with with, you know, death by slides or just sort of watching me uh code. So, I'm going to
1:031 minute, 3 secondskeep it nice and concise and then, you know, hopefully leave a lot of time for questions as well. Um, I'm happy to sort
1:101 minute, 10 secondsof take take uh take any question. Is is that fine, Anna and do the questions need to be related to the um do the questions need to be related to the topic at hand?
1:211 minute, 21 secondsI don't think they could be about anything.
1:231 minute, 23 secondsCool. Cool. Okay. Yeah, we'll we'll leave some time towards the end for that. So, I think you know first and foremost I think the the the fundamentals no matter what you're
Chapter 2: Hedera skills
1:311 minute, 31 secondsbuilding or how you're building will be the Hideera skills. So, that you can find at Hideerade Dev uh Hideerira
1:391 minute, 39 secondsskills. I'll put the link inside of the chat.
1:441 minute, 44 secondsUm and you know, I'm sure many of you have have installed skills before.
1:481 minute, 48 secondsThere's two ways. is if you're using claude code then you can install it directly using the the the the claude code CLI but if you're using any other
1:561 minute, 56 secondscoding agent I recommend sort of using npx skills um which is you know uh quite
2:032 minutes, 3 secondsa common CLI tool for installing a set of skills and you you you go to your project you you you install the skills
2:102 minutes, 10 secondslibrary and it will show it will come up and show what all of the skills that we have now we've got a lot of skills Um so
2:192 minutes, 19 secondsyou know if you're using CCIP XLR chain link there's specific skills for that which have context around Hideira what
2:262 minutes, 26 secondsare the contracts what are the um the interfaces you know if you want to use the Hideera agent kit and create your
2:332 minutes, 33 secondsown plug-in if you want to um you know use the Hideera schedule service the Hideera token service pretty much
2:402 minutes, 40 secondseverything X42 for aentic payments pretty much everything we've got a skill for and actually specific to Hackathon
2:482 minutes, 48 secondsons. We have a hackathon um PRD creator, a a product requirements document which will help you with your ideation of your
2:572 minutes, 57 secondsparticular projects. And then once you've finished, we've got a skill for validating your submission, you know, looking at some of the key areas that
3:053 minutes, 5 secondswe're looking at as judges. This will give you a bit of indicative guidance on, you know, where maybe there are strengths and weaknesses and how you can actually present it to us. So this is,
3:143 minutes, 14 secondsyou know, the starting point that I recommend everybody to go to.
3:183 minutes, 18 secondsI, you know, I'm pretty certain everybody here is building with AI. Uh, and the agent skills will give your
3:243 minutes, 24 secondsagent what you need in order to build accurately using the latest Hideera APIs and and and all of that sort of jazz.
3:353 minutes, 35 secondsSo, that's the Hideera skills. Again, really fundamental. Uh, the other one that you might want to install is the Hideera Docs.
Chapter 3: Hedera docs MCP
3:433 minutes, 43 secondsSo, sorry, the Hideera Docs MCP.
3:473 minutes, 47 secondsSo what this does it's a it's an MCP server which you again integrate with
3:543 minutes, 54 secondsyour um with your coding agent. So whether that's claude code, codeex, whatever you're using, you can integrate this docp and it allows your agent to
4:024 minutes, 2 secondsreally easily search for the relevant uh documentation that's specific to your particular use case or whatever you need
4:104 minutes, 10 secondsto build. You know, there's a nice call to action right at the top as well.
4:124 minutes, 12 secondsactually um just as tangent every single one of our docs is you know consumable
4:204 minutes, 20 secondsby AI. So you can just add that MD and this gives you the markdown version of the docs which is very easy for an AI to
4:284 minutes, 28 secondsread you know definitely recommend uh giving this if you do want to have you know a specific doc that you want to share with the AI. There's also the
4:354 minutes, 35 secondsllm's.ext which again you can give to the agent and it will then know exactly how to navigate the docs. Um and the
4:424 minutes, 42 secondssame thing as well with our blogs. So take for example um all of our blogs
4:494 minutes, 49 secondsover here. Let's say this recent blog which I posted about Hadira finance templates. I'll get on to those in a
4:564 minutes, 56 secondsbit. You can also make these readable by markdown just by adding a MD towards the end. Uh so I'm going to share the link
5:055 minutes, 5 secondsto our docs MCP. I'll put that also in the um in the chat. Uh and I think that
5:145 minutes, 14 secondssegus in really well to one of the other tools that I want to show you which is the uh which is the scaffold hari.
Chapter 4: Scaffold HBAR
5:245 minutes, 24 secondsSo the scaffold hari is a new CLI that we've been that that that we've just released. you you you you set it up by
5:335 minutes, 33 secondsusing MPX Scaffold HAR and we can have a look at what that actually does. So you know you'd go over to your terminal MPX scaffold har latest
5:425 minutes, 42 secondsinstall the relevant packages and from here you get access to a wide range of templates and pre-built applications
5:515 minutes, 51 secondsthat you can build on top of. These applications include things like um well first and foremost they include the Hideera skills and the Hideera docs MCP.
6:016 minutes, 1 secondUh but it also includes things like wallet connect out of the box. Um you know testing accounts for uh sorry I need to sneeze.
6:116 minutes, 11 secondsUm apologies. Uh so it gives you you know um it gives you the Hideera skills the Hideera agent MC the docs MCP. It
6:206 minutes, 20 secondsgives you wallet connects out of the box, lots of different light components and and hooks which will allow you to integrate with Hadira quite easily. We
6:286 minutes, 28 secondscan sort of go through some of the uh out of the box templates that we've got.
6:316 minutes, 31 secondsSo, you know, I I recommend checking each of these out uh yourselves. They're all in the documentation and and you
6:386 minutes, 38 secondsknow, relevant blog posts. Um you can choose whether to install the Hideera skills. I'm going to select yes. Uh
6:456 minutes, 45 secondswhich test net you want. Hideera test net of course for us. uh and you can top up with free test net h bar at the portal.
6:546 minutes, 54 secondsUh specify the yarn the the package manager one and this will essentially give you a next.js application with um
7:037 minutes, 3 secondswith smart contracts forge in in foundry or in hard hat
7:117 minutes, 11 secondsuh for you to build on top of and and rapidly build your application on top of the foundations that we've got. Now you might have noticed that there are about
7:197 minutes, 19 secondsfive or six or I think there was six starter templates out of the box. But actually you can also uh you can also
7:277 minutes, 27 secondsadd um you can also add other templates. So we have this sort of community template
7:367 minutes, 36 secondsarchitecture where just by passing in the URL of a particular GitHub repo, you can actually
7:467 minutes, 46 secondsuse somebody else's template. So on here we have, you know, we've got our own Hideira Finance templates and this is going to be particularly relevant with
7:547 minutes, 54 secondssome of the some of the the the prizes that we've got. Um these Hideira finance
8:018 minutes, 1 secondtemplates essentially come with DeFi and um
8:108 minutes, 10 secondsDeFi as well as sort of institutional finance, you know, tokenization for what institutional use cases like bond
8:188 minutes, 18 secondspayments, DVP, collateral mobility, some some highly uh highly spoken about themes in the sort of banking level.
8:268 minutes, 26 secondsRight now there are templates for all of this which might also be helpful for your partic helpful for your particular use case.
8:458 minutes, 45 secondsSo inside of this website which I'll also share the link to you know we've got this um you can filter for different templates depending on what use case you
8:548 minutes, 54 secondswant. Uh in total there are 17. We also had a hackathon where there were lots of community templates in the past um which you can sort of see some of the templates which other people have built.
9:059 minutes, 5 secondsBut I'm going to send a link to all of these URL to all of these blog posts.
9:089 minutes, 8 secondsI'm just going to drop it inside of the inside of the chat too uh so that you can all check it out in your own time.
9:189 minutes, 18 secondsLet's pop it in here.
9:249 minutes, 24 secondsAnd the hackathon that we did a while ago, uh, here the scaffold har template winners. So, these are the the winners from a bounty that we did a while back.
9:359 minutes, 35 secondsYou can use their templates, too. So, I'll share this in the link. And just as a reminder, that's with scaffold har.
9:449 minutes, 44 secondsSo, that's MPX Scaffold HAR.
Chapter 5: Hedera harness
9:499 minutes, 49 secondsThe final thing that I want to share is a pretty interesting uh extension that we have on top of you
9:579 minutes, 57 secondsknow your existing coding agents which is the Hideera harness. So the Hideera harness is essentially a a special
10:0610 minutes, 6 secondsagentic harness that uses Claude behind the scenes. So you do need to be using uses claude code but it uses um it's a
10:1410 minutes, 14 secondsharness on around claude which will help you build an application from start to finish and really what it
10:2210 minutes, 22 secondsdoes is you know you put it you put in a specification if you remember at the beginning we had that hackathon PRD creator uh you can create some sort of
10:3010 minutes, 30 secondsspec some sort of PRD and what this harness does is it is it executes a loop which generates code and then actually
10:3910 minutes, 39 secondsevaluates the code as a separate AI agent and that AI agent can actually the the evaluator does not write code. What
10:4710 minutes, 47 secondsit does is it runs the application itself using the playright CLI. So it actually clicks through the application
10:5410 minutes, 54 secondslike a user would and it gives a fresh perspective of where the app is working, where there are bugs, what looks good,
11:0311 minutes, 3 secondswhat looks bad and then it will give feedback to the generator who will then take that feedback and and and implement it. So you know this might take 30
11:1211 minutes, 12 secondsminutes, an hour, two hours depending on the scope of the uh depending on the scope of the of the of the spec. But you
11:1911 minutes, 19 secondscan see here what it's doing. it's doing these these sort of phases and and really importantly it's that generate test evaluate loop feeding back in a
11:2611 minutes, 26 secondsloop until it's done. So actually, you know, you can build your application and just let it run, you know, kick your feet up, read a book, do whatever you want to do, do some press ups, I don't
11:3511 minutes, 35 secondsknow. Um, and uh, and let Claude just build your application end to end. Uh, I
11:4211 minutes, 42 secondsjust seen a question from Laura, which I'll answer at the end. I I'll save them towards the end, but we're getting there. Um, but certainly if you have
11:5011 minutes, 50 secondsother questions, please, you know, drop them in the chats, get them get them building up.
11:5511 minutes, 55 secondsUh, but that that's pretty much it. I'll drop the link of this one as well. Some people might be interested in using the hideera harness. I think just to recap,
12:0212 minutes, 2 secondswe've got tools for pretty much every single uh type of AI agent. Uh we've got the agent skills. This is kind of the
12:1012 minutes, 10 secondsmost minimal. This is sort of the base level Hadira skills. We've got the Hideera Docs MCP. If you want to be building on top of templates, which I
12:1912 minutes, 19 secondspersonally recommend because it gives you a lot of the scaffolding out of the box, you can also check out Scaffold HAR. um by using it you'll automatically
12:2912 minutes, 29 secondsget the skills and the MCP set up. And then finally, you know, sort of the most uh hands-off approach is the Hideera harness.
12:3812 minutes, 38 secondsThat's the thing where you really just let AI go from, you know, fully autonomous from from end to end. Um I've added the link to all of those inside of
12:4612 minutes, 46 secondsthe chat. That's all I wanted to run through. I told you it'd be nice and tight. you know, I don't want to uh don't want to sort of
Chapter 6: Q&A session
12:5412 minutes, 54 secondsforce the the whole 30 minutes with with showing stuff, but I'm very interested in in answering some questions. So, let's get those goes those coming in.
13:0313 minutes, 3 secondsUm, and I'll start answering some of the questions that we've already got.
13:1013 minutes, 10 secondsSo, the first question that we had was from Oh, it looks like other people can draw. Um, the first question that we've got is from Laura.
13:2313 minutes, 23 secondsSo, Laura asked if uh, can I use your harness with the Max Clawude subscription? Yes. Yeah, you can. So,
13:3213 minutes, 32 secondsthe the harness will automatically detect that you've got clawed code and that you already have an authenticated subscription and it will automatically use that.
13:4313 minutes, 43 secondsWe have Farooq. Uh Baroo is actually one of the winners of a previous hackathon.
13:4813 minutes, 48 secondsFarooq, was it the was it the Scaffold HR hackathon or was it the uh the X42 hackathon? I definitely remember you you
13:5613 minutes, 56 secondsbeing one of the X42. Cool. Let's see if uh if his if his preparation pays off.
14:0314 minutes, 3 secondsUm so your AI have no excuse to hallucinate around. Yeah, that's completely right. If you're using uh the
14:1014 minutes, 10 secondstools that we've got available, you know, the docs MCP, if you're using the the Hadira skills, then certainly there is no excuse. The agent should be well
14:2014 minutes, 20 secondsbehaved and it should, you know, leverage the the skills, leverage the the MCP to make sure that it's getting
14:2714 minutes, 27 secondsaccurate information. Uh, one thing that I would note is, you know, you're probably not going to need every single one of these Hideera skills. So, take a
14:3614 minutes, 36 secondslook at the different skills that we've got. You know, they're sort of relatively well organized in here. Um,
14:4514 minutes, 45 secondsand just sort of pick and choose. You know, you don't need to have every single skill. I mean, one approach that I'd probably take, you know, I'm I'm
14:5214 minutes, 52 secondsvery AI pill, so I I'm, you know, I'm constantly I've got about 20 terminals open up all the time. Um, if you're
15:0015 minutesunsure what you need, just clone this repo and ask Claude or ask OpenAI Codeex or actually apparently the new Gemini
15:0715 minutes, 7 secondsmodel, Gemini Argon by Google is apparently very good. I've not tried it myself yet, but that's apparently very a
15:1415 minutes, 14 secondsvery powerful model. um get your agent to just analyze the skills that we have available and it will be able to
15:2215 minutes, 22 secondsidentify um and it will be able to identify uh it will be able to identify uh which skills are relevant for you.
15:3915 minutes, 39 secondsOkay. So, we've got um
15:4415 minutes, 44 secondsAdri uh Adria who's asked for the DeFi agents track where would the agents
15:5315 minutes, 53 secondstransact? Which protocols is it mostly expected on Hideera itself or outside Hideera protocols too?
16:0216 minutes, 2 secondsSo we're completely open if you do multi-chain you know that there of course will need to be hideera um uh somewhere in the mix but you know if you
16:1016 minutes, 10 secondswant to um do some sort of you know bridging where actually maybe some maybe an investor on hideira is able to use
16:1916 minutes, 19 secondssome crosschain messaging service to interact with a protocol on another network that's completely fine you know totally okay with that just just make
16:2716 minutes, 27 secondssure hideera is is is inside of the um inside of the equation Uh you know one example that you might
16:3416 minutes, 34 secondswant to consider uh you know something which Hadira has uh as a network which is very unique is the Hadira schedule
16:4216 minutes, 42 secondsservice and what the Hideera schedule service is is it essentially allows you to do an
16:5016 minutes, 50 secondsonchain cron job. uh and you can actually use that to then trigger smart contracts on other chains, right?
16:5616 minutes, 56 secondsBecause you can have a onchain cron job which is calling a chain link CCIP um protocol the the chain links
17:0517 minutes, 5 secondscrosschain interoperability protocol and then triggering something on I don't know Robin Hood or on or on base or whatever network you want. So I think
17:1417 minutes, 14 secondsjust to summarize totally fine for you to use other networks and other other protocols just make sure Hideera is
17:2217 minutes, 22 secondsthere and and and and particularly playing an important role.
17:2717 minutes, 27 secondsUh we've got a really good question from Kai. So for the most profitable track is the winner going to be chosen based on
17:3617 minutes, 36 secondsthe amount of profit it makes during the hack? uh like how are you guys going to decide for this track?
17:4417 minutes, 44 secondsAnd it is a really good question because we're going, you know, it it could be
17:5217 minutes, 52 secondsquite easy to uh to game um you know what what I'd love to see
18:0118 minutes, 1 seconddefinitely projects which um projects which will be which will be the winners will be ones that actually do
18:0918 minutes, 9 secondshave that that can actually demonstrate some um
18:1618 minutes, 16 secondsexternal revenue generated and and you know it's it's it's not I I I I I agree it's not
18:2218 minutes, 22 secondsgoing to be an easy track but I'll be honest when I was going through this and I was looking particularly at the guidelines that ETH Global had set they
18:3118 minutes, 31 secondsdid say to you know to to set big goals um and I thought this was a really really good idea so there's going to be
18:3918 minutes, 39 secondsyou know it's not going to be a ah this guy has the uh this this guy has the most volume because that can be easily gained. we we
18:4818 minutes, 48 secondswe will be considering that we will look at you know network transactions is it all coming from you know the same account or or accounts which are related
18:5718 minutes, 57 secondsum and I think you know that there are obviously other aspects to the track which is you know actually from a um uh
19:0419 minutes, 4 secondstechnically does it make sense because if if it's a rubbish business case but it's making loads of money then that's that kind of also indicates that it's
19:1319 minutes, 13 secondsbeen gamed um so you know I
19:2219 minutes, 22 secondsit's not it's not going to be a case of right this guy has the most inbound revenue therefore he wins. There's going to be more nuance nuance than that.
19:4419 minutes, 44 secondsSo I mean, yeah, it's, you know, it's I consider it as as as a plus point. Yeah, I think I'd put it like that. You know,
19:5119 minutes, 51 secondssimilarly having it on mainet, I I think that that that's another um that that that's another sort of, you know, it's
19:5819 minutes, 58 secondsharder to game on mainet than uh than it is on test net.
20:0420 minutes, 4 secondsI mean, unless you know, unless you're looking to to to get the cash out and and uh and and put pump some, you know,
20:1120 minutes, 11 secondsmainet bags, but but equally, it's also quite easy to spot when it is being gamed. Um, and you know, you can look at sort of the the times of transactions,
20:2020 minutes, 20 secondsyou can look at the relationships of of accounts. Uh, so we we we certainly will be looking at that.
20:3020 minutes, 30 secondsI think Laura, if you've, you know, if you've already got a multi-chain bot, then, you know, that that's that's really great. I think that's a uh, you
20:3820 minutes, 38 secondsknow, show shows that it's possible. So, I'd love to be I'd love to see that uh, and see what you've got.
20:4820 minutes, 48 secondsAnother option would be you know if you've got um you know another option would be if that b if if the particular
20:5620 minutes, 56 secondsagent is trading on defy protocols then we can look at profitability you know that that that's much harder to game if
21:0421 minutes, 4 secondsit's actually trading tokens and making money [snorts] to tokens which have value.
21:1321 minutes, 13 secondsUh so Abinavv has asked a question are we looking at testn net deployments
21:2121 minutes, 21 secondsor mainnet deployments. It doesn't need to be deployed on mainet doesn't need to be deployed on mainet you know test net is the minimum requirement but if you go
21:3021 minutes, 30 secondsthrough to mainet and you know particularly with that most profitable agent one if you go through to mainet then that will be that that that that
21:4021 minutes, 40 secondswill be a good signal to the judges. Um and you know it will it will definitely
21:4821 minutes, 48 secondsuh that there will certainly be bias towards that.
21:5421 minutes, 54 secondsSo we've got Agent City Emory. What's the most possibility to scale up and the end goals for this mate?
22:0322 minutes, 3 secondsUm Emory, do do you mind rephrasing the question? I I think I get the gist, but
22:1122 minutes, 11 secondsit'd be good just to have um if you could just rephrase it just so I'm I'm 100% clear and then then then I can get to that one.
22:2022 minutes, 20 secondsUh we've got a question from Churag, which is tell us what thing you'll be looking at
22:2922 minutes, 29 secondsin the smartest agent track. You know, I I I think there is some obviously we we do have some details on that track
22:3622 minutes, 36 secondsitself. For me, what's going to be really what what will stand out for me is
22:4522 minutes, 45 secondsnovelty. Something which is new and not just a reskin of, you know,
22:5422 minutes, 54 secondsexisting functionality that's been around for for um not just a reskin of something that's been around, you know, for for a long
23:0323 minutes, 3 secondstime. You know, something that already exists on Salana, bring it over to Hideera. that that's not gonna, you know, not not really looking for that sort of stuff. uh what what what I want
23:1123 minutes, 11 secondsis again from the from the feedback from the uh guidelines we got it was to think big have open-ended goals but definitely
23:1823 minutes, 18 secondsnovelty something which is wow okay this can only be done because of AI and and agentic reasoning
23:2723 minutes, 27 secondsum and is thinking outside of the box of where AI agents and just AI in general
23:3723 minutes, 37 secondscan be um uh can interact with with blockchain. So it's it you know it's quite broad in the sense that it can
23:4523 minutes, 45 secondseither be a blockchain platform that uses AI or an AI platform that uses blockchain that that doesn't matter so
23:5423 minutes, 54 secondsmuch but it's more about the novelty that okay this is a quite a unique idea which
24:0124 minutes, 1 secondum this is a a unique idea which you know isn't just a port of of another protocol or another blockchain's uh work.
24:1424 minutes, 14 secondsSo we've got a question from uh Nisar which who she uh they ask does the
24:2124 minutes, 21 secondsagents need to be related with DeFi only or can we also make it in a way that it
24:2824 minutes, 28 secondsis an onchain agent for other domain or maybe infrastructure for agents to use.
24:3224 minutes, 32 secondsYeah. Yeah. That that's you know that that should be fine. um doesn't need to be related to DeFi for the smartest agent track or for the most profitable agent.
24:4324 minutes, 43 secondsSo yeah, as I think you know let's let's of course make sure it is agents as per the you know the the theme of the
24:5124 minutes, 51 secondshackathon of the of the hackathon and then of course let's make sure that there is a hideera component uh but it doesn't need to be you know uh what's
25:0025 minutesthe word sort of um shoehorned into a particular DeFi perspective.
25:0925 minutes, 9 secondsQuestion from Adria who asks, "Does it have to be an agent or can we create
25:1625 minutes, 16 secondsagent builders and other products around agents?" Um,
25:2325 minutes, 23 secondsI think, you know, similar to the question above, yes, that's fine. you know, especially if
25:3025 minutes, 30 secondsuh yeah, I guess I'm not 100% sure on the question because an agent builder
25:3625 minutes, 36 secondsbuilds agents and products around agents need agents. So,
25:4425 minutes, 44 secondsthere's always still going to be an agent involved. So, yes, you know, it doesn't need to, but I I think that
25:5125 minutes, 51 secondsthere is that breadth there. There is that breadth. It doesn't need to specifically be I'm building an agent.
25:5625 minutes, 56 secondsIt can be something which is, you know, for agents and but you're still going to have an agent and that that will still be part of the showcase. An agent interacting with it, for example.
26:1226 minutes, 12 secondsAre agents expected to generate real revenue or transact with each other or is a working demonstration sufficient?
26:1926 minutes, 19 secondsSo, another really good question. What I would say is aim to actually create real revenue, right? Because basically, you
26:2826 minutes, 28 secondsknow, there's going to be, let's say, 50 people or so sub take taking part in this particular bounty. May maybe more
26:3526 minutes, 35 secondsactually. I don't know. We haven't seen the the submissions yet. And you'll be competing against people who will be
26:4326 minutes, 43 secondsdoing it. So, if you want to be in the top three, I think the top prize for this is $4,000. you know, that that person at the top is is is almost it's
26:5226 minutes, 52 secondsit's like very likely that they actually will be um that they actually will be having an agent that generates real revenue. So, if you want to get the winning spot, you know, go for it.
27:0327 minutes, 3 secondsActually, again, it's not it's not going to be easy. It's not going to be our vibe code this and there's going to be a bit more depth to it. But I think that's the fun part because, you know, now now
27:1127 minutes, 11 secondswe live in a world where actually software is quite easy. um uh software is is you know that can be done in a day
27:2027 minutes, 20 secondsor or less but actually there's another side to which is okay what are we using the software for and that that's kind of what what we're quite interested in here. So note that you know you're going
27:2827 minutes, 28 secondsto be competing against people who will be making that extra mile and you know what that means is if you want to get
27:3527 minutes, 35 secondsthe winning spot you'll have to you'll have to compete in the top leagues. Uh I hope that answered that question.
27:4427 minutes, 44 secondsSo, we've got a question from Iony and let's I'm happy to go on for another three or you know what time did we start? Um Anna was it about five past?
27:5427 minutes, 54 secondsYou can go a few minutes over.
27:5627 minutes, 56 secondsYeah. Cool. Okay. Yeah. Happy to overrun. Uh so I only said can we deploy our agents to mainet but use paper
28:0328 minutes, 3 secondstrades. So yes, you can do that. And and I I think again similar to the to the question after to the question before,
28:0928 minutes, 9 secondsyou know, we'll we'll we'll probably be able to detect I'm I'm very confident we'll be able to detect if it's paper
28:1628 minutes, 16 secondstraits. Um so, you know, if you're the if if if that's the best we've got, then you
28:2328 minutes, 23 secondsmight win. But if somebody else has got something which is actually doing real stuff and you know we can look at the transactions and go oh yeah this is you
28:3228 minutes, 32 secondsknow this is actually for real then um that will have the edge over you.
